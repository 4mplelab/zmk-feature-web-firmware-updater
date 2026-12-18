// Update a half without the bootloader: receive the new image into external flash, check it, then
// copy it over the code partition from RAM and reset. See self_update.c.

#pragma once

#include <stddef.h>
#include <stdint.h>

// Image bytes per data message (fits the Studio RPC payload, the split relay and the USB window).
#define ZFU_SELF_CHUNK 192

enum zfu_self_op {
    ZFU_SELF_OP_BEGIN = 1, // a = size, b = CRC-32 (IEEE) of the image, data = its start address (LE32, optional)
    ZFU_SELF_OP_DATA = 2,  // a = offset, data = the bytes (in order)
    ZFU_SELF_OP_CHECK = 3, // check the received image
    ZFU_SELF_OP_APPLY = 4, // check again, then copy and reset (after the reply leaves)
};

// 0 when this half can update itself (the bootloader accepts a copied image), else a negative errno.
int zfu_self_supported(void);

// Runs one operation on this half. APPLY returns 0 and resets a moment later.
int zfu_self_run(uint8_t op, uint32_t a, uint32_t b, const uint8_t *data, size_t len);

// Central only (split with relay events): runs one operation on the peripheral and waits for it.
int zfu_self_run_peripheral(uint8_t op, uint32_t a, uint32_t b, const uint8_t *data, size_t len);
