#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct { double origin,goal,slope; int64_t start; } WheelCurve;
WheelCurve wheel_step(WheelCurve old, int64_t now, double position, double delta, double lower, double upper);
double wheel_at(WheelCurve c, int64_t us);
#ifdef __cplusplus
}
#endif
