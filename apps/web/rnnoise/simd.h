/* RNNoise picks its SSE code for x86 processors. WebAssembly has the 128-bit part of it, but no AVX;
   the code names that type also where it does not use it. */
#include <smmintrin.h>
typedef __m128i __m256i;
