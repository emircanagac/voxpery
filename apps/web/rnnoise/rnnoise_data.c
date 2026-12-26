#include <stddef.h>

#include "rnnoise_data.h"
#include "weights.inc"

#define ALL_OUT_SIZE (CONV2_OUT_SIZE + GRU1_OUT_SIZE + GRU2_OUT_SIZE + GRU3_OUT_SIZE)

#define FLOAT_LAYER(name, inputs, outputs) \
  linear_init(&model->name, arrays, #name "_bias", NULL, NULL, #name "_weights_float", NULL, NULL, NULL, inputs, outputs)
#define INT8_LAYER(name, idx, diag, inputs, outputs) \
  linear_init(&model->name, arrays, #name "_bias", #name "_subias", #name "_weights_int8", NULL, idx, diag, #name "_scale", inputs, outputs)
#define GRU(name, inputs, size) \
  (INT8_LAYER(name##_input, #name "_input_weights_idx", NULL, inputs, 3 * (size)) \
   || INT8_LAYER(name##_recurrent, #name "_recurrent_weights_idx", #name "_recurrent_weights_diag", size, 3 * (size)))

/* Non-zero when an array is missing or has another size. */
int init_rnnoise(RNNoise *model, const WeightArray *arrays) {
  return FLOAT_LAYER(conv1, 3 * CONV1_IN_SIZE, CONV1_OUT_SIZE)
    || INT8_LAYER(conv2, NULL, NULL, 3 * CONV2_IN_SIZE, CONV2_OUT_SIZE)
    || GRU(gru1, CONV2_OUT_SIZE, GRU1_OUT_SIZE)
    || GRU(gru2, GRU1_OUT_SIZE, GRU2_OUT_SIZE)
    || GRU(gru3, GRU2_OUT_SIZE, GRU3_OUT_SIZE)
    || FLOAT_LAYER(dense_out, ALL_OUT_SIZE, 32)
    || FLOAT_LAYER(vad_dense, ALL_OUT_SIZE, 1);
}
