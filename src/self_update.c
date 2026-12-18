// Update this half without the bootloader.
//
// The new image (the raw bytes of the code partition, as in the .uf2) is received into the
// external QSPI flash, checked (size, CRC-32, vector table), then a function running from RAM with
// interrupts off copies it over the code partition and resets. The Adafruit nRF52 bootloader keeps
// its settings (bank_0 valid, bank_0_crc 0) and only checks that the app's first words are not
// empty, so it starts the new image.
//
// Safety, in the RAM function:
//   1. read the whole staged image the way the copy will and check its CRC: on a mismatch, reset
//      with nothing erased (the running firmware stays);
//   2. erase the app's first page first, then copy pages 1..N-1: a power cut from here leaves the
//      first page empty and the bootloader stays in DFU mode (recoverable over USB);
//   3. check the CRC of what is now in flash, then write the first page last; a mismatch leaves it
//      empty (DFU mode), never a broken image that starts.
// Every wait has a time limit. The settings partition and the bootloader are never written.

#include <string.h>

#include <zephyr/device.h>
#include <zephyr/devicetree.h>
#include <zephyr/drivers/flash.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/crc.h>

#include <nrf.h>

#include "self_update.h"

LOG_MODULE_DECLARE(zmk_web_firmware_updater, CONFIG_ZMK_LOG_LEVEL);

// Only where the keyboard's config says: a partition of the external flash set aside for this (anything
// else there, a file system or a display's pictures, stays untouched).
#if !DT_HAS_CHOSEN(zmk_web_firmware_updater_staging)
#error "zmk-feature-web-firmware-updater: self-update needs chosen zmk,web-firmware-updater-staging (a partition of the external QSPI flash, see the README)"
#endif
#define STAGING_PART DT_CHOSEN(zmk_web_firmware_updater_staging)
#define STAGING_NODE DT_MTD_FROM_FIXED_PARTITION(STAGING_PART)
BUILD_ASSERT(DT_NODE_HAS_COMPAT(STAGING_NODE, nordic_qspi_nor),
             "zmk-feature-web-firmware-updater: the staging partition must be on a nordic,qspi-nor flash");

#define APP_START FIXED_PARTITION_OFFSET(code_partition)
#define APP_MAX FIXED_PARTITION_SIZE(code_partition)
#define STAGING_OFFSET DT_REG_ADDR(STAGING_PART)
#define STAGING_SIZE DT_REG_SIZE(STAGING_PART)
#define PAGE 4096u
#define EXT_SECTOR 4096u
#define DFU_MAGIC_SKIP 0x6d // Adafruit nRF52 bootloader: start the app without the double-reset wait
#define APPLY_DELAY_MS 300  // let the reply leave first

BUILD_ASSERT(STAGING_OFFSET % EXT_SECTOR == 0, "the staging partition must start on a 4 KB sector");
BUILD_ASSERT(STAGING_SIZE >= APP_MAX, "the staging partition must hold the whole code partition");

static const struct device *const ext = DEVICE_DT_GET(STAGING_NODE);

static uint32_t stage_size;
static uint32_t stage_crc;
static uint32_t erased_upto;
static uint32_t written;

static uint32_t page_buf[PAGE / 4] __aligned(4);

int zfu_self_supported(void) {
    if (!device_is_ready(ext)) {
        return -ENODEV;
    }
    // bootloader_settings_t of the Adafruit nRF52 bootloader: bank_0 (16 bits), bank_0_crc (16 bits).
    uint32_t settings = *(volatile uint32_t *)CONFIG_ZMK_WEB_FIRMWARE_UPDATER_BOOTLOADER_SETTINGS_ADDR;
    if ((settings & 0xFFFF) != 0x0001 || (settings >> 16) != 0) {
        LOG_WRN("Self-update off: bootloader settings %08x (needs a valid bank 0 without CRC)", settings);
        return -ENOTSUP;
    }
    return 0;
}

static int stage_begin(uint32_t size, uint32_t crc, const uint8_t *data, size_t len) {
    int err = zfu_self_supported();
    if (err) {
        return err;
    }
    // The address the image was built for, when given: it must be where it is copied to.
    if (len >= 4 && sys_get_le32(data) != APP_START) {
        return -EFAULT;
    }
    if (size < 8 || size > APP_MAX) {
        return -EFBIG;
    }
    stage_size = size;
    stage_crc = crc;
    erased_upto = 0;
    written = 0;
    return 0;
}

static int stage_data(uint32_t off, const uint8_t *data, size_t len) {
    if (stage_size == 0 || len == 0 || off + len > stage_size) {
        return -EINVAL;
    }
    if (off + len <= written) {
        return 0; // sent again (its answer was lost): already here; the check finds any difference
    }
    if (off != written) {
        return -EINVAL;
    }
    while (erased_upto < off + len) {
        int err = flash_erase(ext, STAGING_OFFSET + erased_upto, EXT_SECTOR);
        if (err) {
            return err;
        }
        erased_upto += EXT_SECTOR;
    }
    int err = flash_write(ext, STAGING_OFFSET + off, data, len);
    if (err) {
        return err;
    }
    written += len;
    return 0;
}

static int stage_check(void) {
    if (stage_size == 0 || written != stage_size) {
        return -EINVAL;
    }
    uint32_t crc = 0;
    for (uint32_t off = 0; off < stage_size; off += PAGE) {
        uint32_t n = MIN(PAGE, stage_size - off);
        int err = flash_read(ext, STAGING_OFFSET + off, page_buf, n);
        if (err) {
            return err;
        }
        if (off == 0) {
            uint32_t sp = page_buf[0], reset = page_buf[1];
            if (sp < 0x20000000u || sp > 0x20040000u || !(reset & 1u) || reset < APP_START ||
                reset >= APP_START + stage_size) {
                return -ENOEXEC;
            }
        }
        crc = crc32_ieee_update(crc, (const uint8_t *)page_buf, n);
    }
    return crc == stage_crc ? 0 : -EBADMSG;
}

// ---- RAM only below: no calls into flash, interrupts off. ----

static __ramfunc void nvmc_wait(void) {
    while (NRF_NVMC->READY == 0) {
    }
}

static __ramfunc void page_erase(uint32_t addr) {
    NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Een;
    __DSB();
    NRF_NVMC->ERASEPAGE = addr;
    nvmc_wait();
    NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Ren;
    __DSB();
}

static __ramfunc void page_write(uint32_t addr) {
    volatile uint32_t *dst = (volatile uint32_t *)addr;
    volatile uint32_t *src = page_buf;
    NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Wen;
    __DSB();
    for (uint32_t i = 0; i < PAGE / 4; i++) {
        uint32_t w = src[i];
        if (w != 0xFFFFFFFFu) {
            dst[i] = w;
            nvmc_wait();
        }
    }
    NRF_NVMC->CONFIG = NVMC_CONFIG_WEN_Ren;
    __DSB();
}

// Wait for the QSPI READY event; false after about 1 s.
static __ramfunc bool qspi_wait(void) {
    for (uint32_t n = 0; n < 16000000u; n++) {
        if (NRF_QSPI->EVENTS_READY) {
            return true;
        }
    }
    return false;
}

static __ramfunc bool ext_read(uint32_t off) {
    NRF_QSPI->READ.SRC = STAGING_OFFSET + off;
    NRF_QSPI->READ.DST = (uint32_t)page_buf;
    NRF_QSPI->READ.CNT = PAGE;
    NRF_QSPI->EVENTS_READY = 0;
    NRF_QSPI->TASKS_READSTART = 1;
    return qspi_wait();
}

static __ramfunc void reset_now(uint8_t gpregret) {
    NRF_POWER->GPREGRET = gpregret;
    __DSB();
    SCB->AIRCR = (0x5FAu << SCB_AIRCR_VECTKEY_Pos) | SCB_AIRCR_SYSRESETREQ_Msk;
    __DSB();
    for (;;) {
    }
}

static __ramfunc void feed_wdt(void) {
    if (NRF_WDT->RUNSTATUS) {
        for (int i = 0; i < 8; i++) {
            if (NRF_WDT->RREN & (1u << i)) {
                NRF_WDT->RR[i] = WDT_RR_RR_Reload;
            }
        }
    }
}

static __ramfunc uint32_t crc_update(uint32_t crc, const volatile uint8_t *p, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) {
        crc ^= p[i];
        for (int k = 0; k < 8; k++) {
            crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
        }
    }
    return crc;
}

static __ramfunc void copy_and_reset(uint32_t size, uint32_t want_crc) {
    uint32_t pages = (size + PAGE - 1) / PAGE;
    uint32_t crc;

    NRF_NVMC->ICACHECNF = 0; // read back what was written, not a cached line

    // nrfx deactivates and disables the QSPI after each operation: enable and activate it again.
    NRF_QSPI->ENABLE = 1;
    NRF_QSPI->EVENTS_READY = 0;
    NRF_QSPI->TASKS_ACTIVATE = 1;
    if (!qspi_wait()) {
        reset_now(0);
    }

    // 1. Read and check the whole image. Nothing is erased yet.
    crc = 0xFFFFFFFFu;
    for (uint32_t p = 0; p < pages; p++) {
        feed_wdt();
        if (!ext_read(p * PAGE)) {
            reset_now(0);
        }
        crc = crc_update(crc, (const volatile uint8_t *)page_buf, MIN(PAGE, size - p * PAGE));
    }
    if (~crc != want_crc) {
        reset_now(0);
    }

    // 2. Copy, first page erased first.
    page_erase(APP_START);
    for (uint32_t p = 1; p < pages; p++) {
        feed_wdt();
        if (!ext_read(p * PAGE)) {
            reset_now(0);
        }
        page_erase(APP_START + p * PAGE);
        page_write(APP_START + p * PAGE);
    }

    // 3. Check what is in flash now, then write the first page.
    feed_wdt();
    if (!ext_read(0)) {
        reset_now(0);
    }
    crc = crc_update(0xFFFFFFFFu, (const volatile uint8_t *)page_buf, MIN(PAGE, size));
    for (uint32_t p = 1; p < pages; p++) {
        feed_wdt();
        crc = crc_update(crc, (const volatile uint8_t *)(APP_START + p * PAGE), MIN(PAGE, size - p * PAGE));
    }
    if (~crc != want_crc) {
        reset_now(0);
    }
    page_write(APP_START);
    reset_now(DFU_MAGIC_SKIP);
}

// ---- back in flash ----

static void apply_work_handler(struct k_work *work) {
    int err = stage_check(); // read it again just before
    if (err) {
        LOG_ERR("Self-update refused (%d)", err);
        return;
    }
    LOG_WRN("Self-update: copying %u bytes and resetting", stage_size);
    k_msleep(50); // the log line
    (void)irq_lock();
    copy_and_reset(stage_size, stage_crc);
}

static K_WORK_DELAYABLE_DEFINE(apply_work, apply_work_handler);

int zfu_self_run(uint8_t op, uint32_t a, uint32_t b, const uint8_t *data, size_t len) {
    switch (op) {
    case ZFU_SELF_OP_BEGIN:
        return stage_begin(a, b, data, len);
    case ZFU_SELF_OP_DATA:
        return stage_data(a, data, len);
    case ZFU_SELF_OP_CHECK:
        return stage_check();
    case ZFU_SELF_OP_APPLY: {
        int err = stage_check();
        if (!err) {
            k_work_reschedule(&apply_work, K_MSEC(APPLY_DELAY_MS));
        }
        return err;
    }
    default:
        return -ENOTSUP;
    }
}
