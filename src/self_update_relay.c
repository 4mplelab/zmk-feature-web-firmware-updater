// Self-update of the peripheral through the split link: the central gets each operation (from
// Studio RPC) and relays it; the peripheral runs it and relays the result back. One operation at
// a time, the central waits for each result.

#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/byteorder.h>

#include <zmk/event_manager.h>

#include "self_update.h"

LOG_MODULE_DECLARE(zmk_web_firmware_updater, CONFIG_ZMK_LOG_LEVEL);

struct zmk_wfu_cmd {
    uint8_t source;
    uint8_t seq;
    uint8_t op;
    uint8_t len;
    uint32_t a;
    uint32_t b;
    uint8_t data[ZFU_SELF_CHUNK];
};

struct zmk_wfu_res {
    uint8_t source;
    uint8_t seq;
    uint8_t op;
    int32_t err;
};

ZMK_EVENT_DECLARE(zmk_wfu_cmd);
ZMK_EVENT_IMPL(zmk_wfu_cmd);
ZMK_EVENT_DECLARE(zmk_wfu_res);
ZMK_EVENT_IMPL(zmk_wfu_res);

#define CMD_HEADER 11 // seq, op, len, a, b

#if IS_ENABLED(CONFIG_ZMK_SPLIT_ROLE_CENTRAL)

static int cmd_serialize(const struct zmk_wfu_cmd *ev, uint8_t *out, size_t max) {
    if (CMD_HEADER + ev->len > max) {
        return -ENOMEM;
    }
    out[0] = ev->seq;
    out[1] = ev->op;
    out[2] = ev->len;
    sys_put_le32(ev->a, &out[3]);
    sys_put_le32(ev->b, &out[7]);
    memcpy(&out[CMD_HEADER], ev->data, ev->len);
    return CMD_HEADER + ev->len;
}

ZMK_RELAY_EVENT_CENTRAL_TO_PERIPHERAL_SERIALIZE(zmk_wfu_cmd, zfC, source, cmd_serialize);
ZMK_RELAY_EVENT_HANDLE(zmk_wfu_res, zfR, source);

static K_SEM_DEFINE(res_sem, 0, 1);
static uint8_t res_seq;
static int32_t res_err;
static uint8_t next_seq;

static int res_listener(const zmk_event_t *eh) {
    const struct zmk_wfu_res *res = as_zmk_wfu_res(eh);
    if (res && res->source != ZMK_RELAY_EVENT_SOURCE_SELF) {
        res_seq = res->seq;
        res_err = res->err;
        k_sem_give(&res_sem);
    }
    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(zmk_wfu_res_central, res_listener);
ZMK_SUBSCRIPTION(zmk_wfu_res_central, zmk_wfu_res);

int zfu_self_run_peripheral(uint8_t op, uint32_t a, uint32_t b, const uint8_t *data, size_t len) {
    if (len > ZFU_SELF_CHUNK) {
        return -EMSGSIZE;
    }
    struct zmk_wfu_cmd cmd = {
        .source = ZMK_RELAY_EVENT_SOURCE_SELF, .seq = ++next_seq, .op = op, .len = len, .a = a, .b = b};
    memcpy(cmd.data, data, len);
    k_sem_reset(&res_sem);
    raise_zmk_wfu_cmd(cmd);
    // A data message may erase a 4 KB sector of the external flash; check reads the whole image.
    k_timeout_t wait = (op == ZFU_SELF_OP_CHECK || op == ZFU_SELF_OP_APPLY) ? K_SECONDS(10) : K_SECONDS(3);
    while (k_sem_take(&res_sem, wait) == 0) {
        if (res_seq == cmd.seq) {
            return res_err;
        }
        // a late answer to an earlier, timed-out operation
    }
    return -ETIMEDOUT;
}

#else // peripheral

static int cmd_deserialize(struct zmk_wfu_cmd *ev, const uint8_t *in, size_t size) {
    if (size < CMD_HEADER || in[2] > ZFU_SELF_CHUNK || size != CMD_HEADER + in[2]) {
        return -EINVAL;
    }
    ev->seq = in[0];
    ev->op = in[1];
    ev->len = in[2];
    ev->a = sys_get_le32(&in[3]);
    ev->b = sys_get_le32(&in[7]);
    memcpy(ev->data, &in[CMD_HEADER], ev->len);
    return 0;
}

ZMK_RELAY_EVENT_HANDLE_DESERIALIZE(zmk_wfu_cmd, zfC, source, cmd_deserialize);
ZMK_RELAY_EVENT_PERIPHERAL_TO_CENTRAL(zmk_wfu_res, zfR, source);

// Flash work does not belong in the split receive path: run it on the system work queue.
static struct zmk_wfu_cmd pending;
static atomic_t busy;

static void cmd_work_handler(struct k_work *work) {
    int err = zfu_self_run(pending.op, pending.a, pending.b, pending.data, pending.len);
    struct zmk_wfu_res res = {
        .source = ZMK_RELAY_EVENT_SOURCE_SELF, .seq = pending.seq, .op = pending.op, .err = err};
    atomic_clear(&busy);
    raise_zmk_wfu_res(res);
}

static K_WORK_DEFINE(cmd_work, cmd_work_handler);

static int cmd_listener(const zmk_event_t *eh) {
    const struct zmk_wfu_cmd *cmd = as_zmk_wfu_cmd(eh);
    if (!cmd || cmd->source == ZMK_RELAY_EVENT_SOURCE_SELF) {
        return ZMK_EV_EVENT_BUBBLE;
    }
    if (!atomic_cas(&busy, 0, 1)) {
        LOG_WRN("Self-update: operation %u dropped (busy)", cmd->op);
        return ZMK_EV_EVENT_HANDLED;
    }
    pending = *cmd;
    k_work_submit(&cmd_work);
    return ZMK_EV_EVENT_HANDLED;
}

ZMK_LISTENER(zmk_wfu_cmd_peripheral, cmd_listener);
ZMK_SUBSCRIPTION(zmk_wfu_cmd_peripheral, zmk_wfu_cmd);

#endif
