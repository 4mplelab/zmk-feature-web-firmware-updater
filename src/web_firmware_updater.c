// SPDX-License-Identifier: MIT
//
// zmk-feature-web-firmware-updater: lets a web page update this keyboard's firmware over USB.
//
// Each half registers custom settings in the "simplelab__web_fw_updater" namespace:
//   info                read-only "side=left;version=v2.1.2;compat=1" (side: left / right / unibody); a split
//                       central adds ";relay=1" when it relays its peripherals' settings (the page then
//                       reads both halves through one cable), ";relay=0" when it does not
//   features            read-only, what this firmware can do: "zfu1" and CONFIG_ZMK_WEB_FIRMWARE_UPDATER_FEATURES
//   product             read-only, the keyboard's name (the page matches it with firmware.json)
//   bootloader          read-only, how to write it ("adafruit-nrf52": the Adafruit nRF52 serial DFU)
//   source              read-only, where the newest firmware is ("gh:owner/repo" or "url:https://..."),
//                       left out when there is none
//   bootloader_request  1: reboot this half into the bootloader's serial DFU mode
//                       2: erase all saved settings (the whole storage partition, as a settings-reset
//                          firmware does), then the same reboot
//                       writing needs Studio unlock
// The central exposes them over Studio RPC; the peripheral's are reached through the custom settings
// split relay. compat changes only when what the halves exchange changes.
//
// With CONFIG_ZMK_WEB_FIRMWARE_UPDATER_USB_WINDOW (a half without Studio), the same is answered on a small USB
// serial port, one line each. Every line starts with "zfu1 " (the protocol name and version), so text
// that other programs send to a new serial port (modem probes, a terminal opened on the wrong port)
// is ignored, and nothing else is answered:
//   "zfu1 info"         -> "zfu1 info side=left;version=v2.1.2;compat=1;product=lism;bootloader=adafruit-nrf52;
//                           source=gh:owner/repo;features=zfu1,rip-alt;nonce=1a2b3c4d" (one line; source is
//                           left out when there is none; nonce is always last)
//   "zfu1 boot <nonce>" -> "zfu1 ok", then the reboot
//   "zfu1 wipe <nonce>" -> "zfu1 ok", then the erase and the reboot
// boot and wipe need the nonce of the last info reply: a new random one each time, usable once, for
// NONCE_LIFETIME_MS. A wrong, used or expired nonce gets "zfu1 denied" and does nothing.
//
// The window answers everything the page needs without Studio, so a central could use it too (a
// keyboard without custom settings, e.g. on upstream ZMK). That is not supported yet: the module needs
// custom settings, and the page reads the connected half through Studio.

#include <string.h>

#include <zephyr/device.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/reboot.h>
#include <zephyr/sys/util.h>
#include <zephyr/sys/byteorder.h>
#if IS_ENABLED(CONFIG_SOC_FAMILY_NORDIC_NRF)
#include <hal/nrf_power.h>
#endif

#include <zmk/event_manager.h>
#include <cormoran/zmk/custom_settings.h>

#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
#include "self_update.h"
#endif

#if IS_ENABLED(CONFIG_ZMK_CUSTOM_SETTINGS_STUDIO_RPC)
#include <zmk/studio/custom.h>
#include <zmk/studio/core.h>
#include <pb_encode.h>
#endif

#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_USB_WINDOW)
#include <zephyr/drivers/uart.h>
#include <zephyr/random/random.h>
#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
#include <zephyr/sys/base64.h>
#endif
#endif

LOG_MODULE_REGISTER(zmk_web_firmware_updater, CONFIG_ZMK_LOG_LEVEL);

#define WEB_FIRMWARE_UPDATER_SUBSYSTEM_ID "simplelab__web_fw_updater"
#if IS_ENABLED(CONFIG_ZMK_SPLIT) && IS_ENABLED(CONFIG_ZMK_SPLIT_ROLE_CENTRAL)
#if IS_ENABLED(CONFIG_ZMK_CUSTOM_SETTINGS_SPLIT_RPC_RELAY)
#define WEB_FIRMWARE_UPDATER_RELAY ";relay=1"
#else
#define WEB_FIRMWARE_UPDATER_RELAY ";relay=0"
#endif
#else
#define WEB_FIRMWARE_UPDATER_RELAY ""
#endif
#define WEB_FIRMWARE_UPDATER_INFO                                                                             \
    "side=" WEB_FIRMWARE_UPDATER_SIDE ";version=" WEB_FIRMWARE_UPDATER_VERSION                                           \
    ";compat=" STRINGIFY(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_COMPAT) WEB_FIRMWARE_UPDATER_RELAY
// "zfu1" alone when the keyboard adds nothing (its trailing comma is cut by the size).
#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
// self1: this half updates itself without the bootloader (see self_update.h).
#define WEB_FIRMWARE_UPDATER_BUILT_IN_FEATURES "zfu1,self1,"
#else
#define WEB_FIRMWARE_UPDATER_BUILT_IN_FEATURES "zfu1,"
#endif
#define WEB_FIRMWARE_UPDATER_FEATURES WEB_FIRMWARE_UPDATER_BUILT_IN_FEATURES CONFIG_ZMK_WEB_FIRMWARE_UPDATER_FEATURES
#define WEB_FIRMWARE_UPDATER_FEATURES_LEN                                                                     \
    (sizeof(WEB_FIRMWARE_UPDATER_FEATURES) - 1 - (sizeof(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_FEATURES) == 1 ? 1 : 0))

#define FITS(text) (sizeof(text) - 1 <= CONFIG_ZMK_CUSTOM_SETTINGS_VALUE_MAX_SIZE)
BUILD_ASSERT(FITS(WEB_FIRMWARE_UPDATER_INFO), "zmk-feature-web-firmware-updater: the info text (side, version, compat) is "
                                   "longer than CONFIG_ZMK_CUSTOM_SETTINGS_VALUE_MAX_SIZE");
BUILD_ASSERT(FITS(WEB_FIRMWARE_UPDATER_FEATURES), "zmk-feature-web-firmware-updater: CONFIG_ZMK_WEB_FIRMWARE_UPDATER_FEATURES is too long");
BUILD_ASSERT(FITS(WEB_FIRMWARE_UPDATER_PRODUCT), "zmk-feature-web-firmware-updater: the product name is too long");
BUILD_ASSERT(FITS(WEB_FIRMWARE_UPDATER_SOURCE), "zmk-feature-web-firmware-updater: the update source (gh:owner/repo or url:...) "
                                     "is longer than CONFIG_ZMK_CUSTOM_SETTINGS_VALUE_MAX_SIZE");

// Give the RPC response (or the split relay / USB reply) time to leave before the reset.
#define REBOOT_DELAY_MS 300

#if IS_ENABLED(CONFIG_ZMK_CUSTOM_SETTINGS_STUDIO_RPC)
// The custom settings namespace must be a registered Studio subsystem. Requests to the subsystem
// itself are not used: everything goes through the custom settings RPC. The UI URL is this module's
// update page, for Studio apps that link to a subsystem's page.
#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
// Self-update operations (see self_update.h). Request payload (little endian):
//   op (1 byte), target (1 byte: 0 this half, 1 the peripheral), a (4), b (4), data (DATA only)
// Response payload: op (1 byte), error (4 bytes, signed: 0 or a negative errno).
// Studio must be unlocked: the subsystem is open for the custom settings reads.
static uint8_t rpc_response[5];

static bool encode_rpc_response(pb_ostream_t *stream, const pb_field_t *field, void *const *arg) {
    return pb_encode_tag_for_field(stream, field) &&
           pb_encode_string(stream, rpc_response, sizeof(rpc_response));
}

static bool web_firmware_updater_rpc_handle_request(const zmk_custom_CallRequest *request,
                                                    pb_callback_t *encode_response) {
    const uint8_t *in = request->payload.bytes;
    size_t size = request->payload.size;
    int err;

    if (size < 10) {
        return false;
    }
    uint8_t op = in[0];
    uint8_t target = in[1];
    uint32_t a = sys_get_le32(&in[2]);
    uint32_t b = sys_get_le32(&in[6]);
    if (zmk_studio_core_get_lock_state() != ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED) {
        err = -EACCES;
    } else if (target == 0) {
        err = zfu_self_run(op, a, b, &in[10], size - 10);
    } else {
#if IS_ENABLED(CONFIG_ZMK_SPLIT) && IS_ENABLED(CONFIG_ZMK_SPLIT_ROLE_CENTRAL) &&                    \
    IS_ENABLED(CONFIG_ZMK_SPLIT_RELAY_EVENT)
        err = zfu_self_run_peripheral(op, a, b, &in[10], size - 10);
#else
        err = -ENOTSUP;
#endif
    }
    rpc_response[0] = op;
    sys_put_le32((uint32_t)err, &rpc_response[1]);
    encode_response->funcs.encode = encode_rpc_response;
    encode_response->arg = NULL;
    return true;
}
#else
static bool web_firmware_updater_rpc_handle_request(const zmk_custom_CallRequest *request,
                                         pb_callback_t *encode_response) {
    return false;
}
#endif

static struct zmk_rpc_custom_subsystem_meta web_firmware_updater_subsystem_meta = {
    ZMK_RPC_CUSTOM_SUBSYSTEM_UI_URLS("https://4mplelab.github.io/zmk-feature-web-firmware-updater/"),
    .security = ZMK_STUDIO_RPC_HANDLER_UNSECURED,
};

ZMK_RPC_CUSTOM_SUBSYSTEM(simplelab__web_fw_updater, &web_firmware_updater_subsystem_meta,
                         web_firmware_updater_rpc_handle_request);
#endif

// A read-only string: the only accepted value is the built-in one.
#define READ_ONLY_STRING(_name, _key, _value_struct)                                              \
    static const struct zmk_custom_setting_value _name##_only[] = {_value_struct};                \
    ZMK_CUSTOM_SETTING_DEFINE(_name, WEB_FIRMWARE_UPDATER_SUBSYSTEM_ID, _key,                                 \
                              ZMK_CUSTOM_SETTING_VALUE_TYPE_STRING, _value_struct,                 \
                              ZMK_CUSTOM_SETTING_CONFIDENTIALITY_RPC_PUBLIC,                       \
                              ZMK_CUSTOM_SETTING_PERMISSION_UNSECURE,                              \
                              ZMK_CUSTOM_SETTING_PERMISSION_SECURE,                                \
                              ((struct zmk_custom_setting_constraint){                             \
                                  .type = ZMK_CUSTOM_SETTING_CONSTRAINT_OPTIONS,                   \
                                  .options = {.values = _name##_only, .labels = NULL, .count = 1}, \
                              }))

READ_ONLY_STRING(web_firmware_updater_info, "info", ZMK_CUSTOM_SETTING_VALUE_STRING(WEB_FIRMWARE_UPDATER_INFO));
READ_ONLY_STRING(web_firmware_updater_features, "features",
                 ((struct zmk_custom_setting_value){.type = ZMK_CUSTOM_SETTING_VALUE_TYPE_STRING,
                                                    .size = WEB_FIRMWARE_UPDATER_FEATURES_LEN,
                                                    .string_value = WEB_FIRMWARE_UPDATER_FEATURES}));
READ_ONLY_STRING(web_firmware_updater_product, "product", ZMK_CUSTOM_SETTING_VALUE_STRING(WEB_FIRMWARE_UPDATER_PRODUCT));
READ_ONLY_STRING(web_firmware_updater_bootloader, "bootloader",
                 ZMK_CUSTOM_SETTING_VALUE_STRING(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_BOOTLOADER));
// CMake defines WEB_FIRMWARE_UPDATER_SOURCE_NONE when this firmware has no update source.
#ifndef WEB_FIRMWARE_UPDATER_SOURCE_NONE
READ_ONLY_STRING(web_firmware_updater_source, "source", ZMK_CUSTOM_SETTING_VALUE_STRING(WEB_FIRMWARE_UPDATER_SOURCE));
#endif

enum bootloader_request {
    REQUEST_NONE = 0,
    REQUEST_BOOTLOADER = 1,
    REQUEST_WIPE_THEN_BOOTLOADER = 2,
};

// Writing requires Studio unlock (the relay carries the central's unlock to the peripheral).
ZMK_CUSTOM_SETTING_DEFINE(web_firmware_updater_bootloader_request, WEB_FIRMWARE_UPDATER_SUBSYSTEM_ID, "bootloader_request",
                          ZMK_CUSTOM_SETTING_VALUE_TYPE_INT32,
                          ZMK_CUSTOM_SETTING_VALUE_INT32(REQUEST_NONE),
                          ZMK_CUSTOM_SETTING_CONFIDENTIALITY_RPC_PUBLIC,
                          ZMK_CUSTOM_SETTING_PERMISSION_UNSECURE,
                          ZMK_CUSTOM_SETTING_PERMISSION_SECURE,
                          ZMK_CUSTOM_SETTING_RANGE_INT32(REQUEST_NONE,
                                                         REQUEST_WIPE_THEN_BOOTLOADER));

static bool wipe_before_reboot;

// Same as the settings-reset firmware: erase the whole storage partition (keymap, custom
// settings, Bluetooth bonds, the split pairing). Nothing may be saved after this, so the reboot
// follows at once.
static void wipe_settings(void) {
#if IS_ENABLED(CONFIG_FLASH_MAP) && FIXED_PARTITION_EXISTS(storage_partition)
    const struct flash_area *fa;
    int err = flash_area_open(FIXED_PARTITION_ID(storage_partition), &fa);
    if (err) {
        LOG_ERR("Cannot open the settings storage (%d)", err);
        return;
    }
    err = flash_area_erase(fa, 0, fa->fa_size);
    flash_area_close(fa);
    if (err) {
        LOG_ERR("Cannot erase the settings storage (%d)", err);
    } else {
        LOG_INF("Erased the settings storage");
    }
#else
    LOG_ERR("No storage_partition to erase");
#endif
}

static void reboot_work_handler(struct k_work *work) {
    if (wipe_before_reboot) {
        wipe_settings();
    }
    LOG_INF("Rebooting into the serial bootloader");
#if IS_ENABLED(CONFIG_SOC_FAMILY_NORDIC_NRF)
    nrf_power_gpregret_set(NRF_POWER, 0, CONFIG_ZMK_WEB_FIRMWARE_UPDATER_DFU_MAGIC);
#else
    LOG_WRN("No bootloader request register on this SoC: a plain reboot");
#endif
    sys_reboot(SYS_REBOOT_WARM);
}

static K_WORK_DELAYABLE_DEFINE(reboot_work, reboot_work_handler);

static void request_serial_bootloader(bool wipe) {
    wipe_before_reboot = wipe_before_reboot || wipe;
    k_work_reschedule(&reboot_work, K_MSEC(REBOOT_DELAY_MS));
}

// The request must never stay in flash: a saved request would reboot this half on every start.
static void clear_request(void) {
    zmk_custom_setting_reset(&web_firmware_updater_bootloader_request);
}

static int web_firmware_updater_listener(const zmk_event_t *eh) {
    int32_t request = REQUEST_NONE;

    if (as_zmk_custom_settings_initialized(eh)) {
        LOG_INF("info=%s features=%.*s product=%s bootloader=%s source=%s", WEB_FIRMWARE_UPDATER_INFO,
                (int)WEB_FIRMWARE_UPDATER_FEATURES_LEN, WEB_FIRMWARE_UPDATER_FEATURES, WEB_FIRMWARE_UPDATER_PRODUCT,
                CONFIG_ZMK_WEB_FIRMWARE_UPDATER_BOOTLOADER, WEB_FIRMWARE_UPDATER_SOURCE);
        // A request left from an interrupted reboot: clear it, do not act on it.
        if (zmk_custom_setting_get_int32(&web_firmware_updater_bootloader_request, &request) == 0 &&
            request != REQUEST_NONE) {
            LOG_WRN("Clearing a saved bootloader request");
            clear_request();
        }
        return ZMK_EV_EVENT_BUBBLE;
    }

    const struct zmk_custom_setting_changed *changed = as_zmk_custom_setting_changed(eh);
    if (!changed || changed->setting != &web_firmware_updater_bootloader_request ||
        (changed->kind != ZMK_CUSTOM_SETTING_CHANGED_VALUE_UPDATED &&
         changed->kind != ZMK_CUSTOM_SETTING_CHANGED_SAVED)) {
        return ZMK_EV_EVENT_BUBBLE;
    }
    if (zmk_custom_setting_get_int32(&web_firmware_updater_bootloader_request, &request) == 0 &&
        request != REQUEST_NONE) {
        clear_request();
        request_serial_bootloader(request == REQUEST_WIPE_THEN_BOOTLOADER);
    }
    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(web_firmware_updater, web_firmware_updater_listener);
ZMK_SUBSCRIPTION(web_firmware_updater, zmk_custom_settings_initialized);
ZMK_SUBSCRIPTION(web_firmware_updater, zmk_custom_setting_changed);

#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_USB_WINDOW)

static const struct device *const window_uart = DEVICE_DT_GET(DT_CHOSEN(zmk_web_firmware_updater_uart));

#define WINDOW_PREFIX "zfu1 "
#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
#define WINDOW_LINE_MAX 300 // "zfu1 data <offset> <base64 of ZFU_SELF_CHUNK bytes>"
#else
#define WINDOW_LINE_MAX 32
#endif
#define NONCE_LIFETIME_MS 10000

// Filled by the ISR, handled in a work item (the nonce comes from the entropy driver, which may
// not be used from an interrupt). A line that arrives while one is waiting is dropped.
static char line[WINDOW_LINE_MAX + 1];
static size_t line_len;
static bool line_overflow;
static char pending_line[WINDOW_LINE_MAX + 1];
static atomic_t line_waiting;

static char reply_buf[320];
static const char *pending_reply;
static size_t pending_len;

static uint32_t nonce;
static int64_t nonce_until;

static void reply(const char *text) {
    unsigned int key = irq_lock();
    pending_reply = text;
    pending_len = strlen(text);
    irq_unlock(key);
    uart_irq_tx_enable(window_uart);
}

// True once for the nonce of the last info reply, while it is fresh.
static bool take_nonce(const char *text) {
    char expected[9];
    bool ok = nonce_until != 0 && k_uptime_get() < nonce_until;
    snprintk(expected, sizeof(expected), "%08x", nonce);
    ok = ok && strcmp(text, expected) == 0;
    nonce_until = 0; // a wrong guess also ends it: the next try needs a new info
    return ok;
}

#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
// "zfu1 self begin <size hex> <crc32 hex> [<start address hex>]" / "self data <offset hex> <base64>" / "self check" /
// "self apply <nonce>" -> "zfu1 self <error>" (0 or a negative errno; apply resets a moment later).
static void window_self(const char *args) {
    static uint8_t bin[ZFU_SELF_CHUNK];
    char *end;
    int err;

    if (strncmp(args, "begin ", 6) == 0) {
        uint32_t size = strtoul(args + 6, &end, 16);
        uint32_t crc = strtoul(end, &end, 16);
        uint8_t start[4];
        size_t n = 0;
        while (*end == ' ') {
            end++;
        }
        if (*end) { // the address the image was built for: refused unless it is where it goes
            sys_put_le32(strtoul(end, NULL, 16), start);
            n = sizeof(start);
        }
        err = zfu_self_run(ZFU_SELF_OP_BEGIN, size, crc, start, n);
    } else if (strncmp(args, "data ", 5) == 0) {
        uint32_t off = strtoul(args + 5, &end, 16);
        size_t n = 0;
        while (*end == ' ') {
            end++;
        }
        err = base64_decode(bin, sizeof(bin), &n, (const uint8_t *)end, strlen(end)) ? -EINVAL
                                                                                    : zfu_self_run(ZFU_SELF_OP_DATA, off, 0, bin, n);
    } else if (strcmp(args, "check") == 0) {
        err = zfu_self_run(ZFU_SELF_OP_CHECK, 0, 0, NULL, 0);
    } else if (strncmp(args, "apply ", 6) == 0) {
        err = take_nonce(args + 6) ? zfu_self_run(ZFU_SELF_OP_APPLY, 0, 0, NULL, 0) : -EACCES;
    } else {
        err = -ENOTSUP;
    }
    snprintk(reply_buf, sizeof(reply_buf), WINDOW_PREFIX "self %d\r\n", err);
    reply(reply_buf);
}
#endif

static void handle_line(struct k_work *work) {
    const char *cmd = pending_line + strlen(WINDOW_PREFIX);

    if (strcmp(cmd, "info") == 0) {
        do {
            nonce = sys_rand32_get();
        } while (nonce == 0);
        nonce_until = k_uptime_get() + NONCE_LIFETIME_MS;
        snprintk(reply_buf, sizeof(reply_buf),
                 WINDOW_PREFIX "info " WEB_FIRMWARE_UPDATER_INFO ";product=" WEB_FIRMWARE_UPDATER_PRODUCT
                               ";bootloader=" CONFIG_ZMK_WEB_FIRMWARE_UPDATER_BOOTLOADER "%s%s;features=%.*s;nonce=%08x\r\n",
#ifdef WEB_FIRMWARE_UPDATER_SOURCE_NONE
                 "", "",
#else
                 ";source=", WEB_FIRMWARE_UPDATER_SOURCE,
#endif
                 (int)WEB_FIRMWARE_UPDATER_FEATURES_LEN, WEB_FIRMWARE_UPDATER_FEATURES, nonce);
        reply(reply_buf);
    } else if (strncmp(cmd, "boot ", 5) == 0 || strncmp(cmd, "wipe ", 5) == 0) {
        bool wipe = cmd[0] == 'w';
        if (take_nonce(cmd + 5)) {
            reply(WINDOW_PREFIX "ok\r\n");
            request_serial_bootloader(wipe);
        } else {
            reply(WINDOW_PREFIX "denied\r\n");
        }
#if IS_ENABLED(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
    } else if (strncmp(cmd, "self ", 5) == 0) {
        window_self(cmd + 5);
#endif
    } else {
        reply(WINDOW_PREFIX "unknown\r\n");
    }
    atomic_clear(&line_waiting);
}

static K_WORK_DEFINE(line_work, handle_line);

static void line_done(void) {
    line[line_len] = '\0';
    // Only lines of this protocol; anything else (modem probes, stray text) is ignored silently.
    if (line_overflow || strncmp(line, WINDOW_PREFIX, strlen(WINDOW_PREFIX)) != 0 ||
        !atomic_cas(&line_waiting, 0, 1)) {
        return;
    }
    memcpy(pending_line, line, line_len + 1);
    k_work_submit(&line_work);
}

static void window_isr(const struct device *dev, void *user_data) {
    while (uart_irq_update(dev) && uart_irq_is_pending(dev)) {
        if (uart_irq_rx_ready(dev)) {
            uint8_t buf[16];
            int n = uart_fifo_read(dev, buf, sizeof(buf));
            for (int i = 0; i < n; i++) {
                if (buf[i] == '\r' || buf[i] == '\n') {
                    line_done();
                    line_len = 0;
                    line_overflow = false;
                } else if (line_len < WINDOW_LINE_MAX) {
                    line[line_len++] = buf[i];
                } else {
                    line_overflow = true;
                }
            }
        }
        if (uart_irq_tx_ready(dev)) {
            if (pending_len == 0) {
                uart_irq_tx_disable(dev);
            } else {
                int n = uart_fifo_fill(dev, (const uint8_t *)pending_reply, pending_len);
                if (n > 0) {
                    pending_reply += n;
                    pending_len -= n;
                }
            }
        }
    }
}

static int web_firmware_updater_window_init(void) {
    if (!device_is_ready(window_uart)) {
        LOG_ERR("USB window UART is not ready");
        return -ENODEV;
    }
    uart_irq_callback_set(window_uart, window_isr);
    uart_irq_rx_enable(window_uart);
    return 0;
}

SYS_INIT(web_firmware_updater_window_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

#endif // CONFIG_ZMK_WEB_FIRMWARE_UPDATER_USB_WINDOW
