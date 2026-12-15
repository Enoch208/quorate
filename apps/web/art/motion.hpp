#pragma once
#include "paint.hpp"
#include <fstream>
#include <iomanip>
#include <string>

struct Pose {
  double x = 0, y = 0, angle = 0;
};

void cycle(std::ostream &css, const std::string &name,
           std::initializer_list<std::pair<double, Pose>> cues) {
  css << "@keyframes " << name << " {\n";
  for (auto [time, p] : cues) {
    const double rad = p.angle * tau / 360;
    const double scale = 1 / (std::abs(std::sin(rad)) + std::abs(std::cos(rad)));
    css << "  " << time << "% {transform:translate(" << p.x * 100 << "%," << p.y * 100 << "%)";
    if (p.angle != 0)
      css << " rotate(" << p.angle << "deg) scale(" << scale << ")";
    css << "}\n";
  }
  css << "}\n";
}

void choreography() {
  std::ofstream out("app/motion.css");
  out << std::setprecision(5);
  const Pose still{}, hiddenLeft{-1, 0}, hiddenRight{1, 0}, below{0, 1};
  const Pose east{1, 0}, west{-1, 0}, diamond{0, 0, 45}, westDiamond{-1, 0, 45}, eastDiamond{1, 0, 45};
  cycle(
      out, "left-base",
      {{0, hiddenLeft}, {17, hiddenLeft}, {23, still}, {76, still}, {82, hiddenLeft}, {100, hiddenLeft}});
  cycle(out, "left-roll",
        {{0, still},
         {19, still},
         {25, eastDiamond},
         {43, eastDiamond},
         {48, east},
         {62, east},
         {67, eastDiamond},
         {74, eastDiamond},
         {80, still},
         {100, still}});
  cycle(out, "club-step",
        {{0, still}, {17, still}, {23, {2, 0}}, {76, {2, 0}}, {82, still}, {100, still}});
  cycle(out, "right-base",
        {{0, still},
         {8, still},
         {14, westDiamond},
         {31, westDiamond},
         {36, west},
         {58, west},
         {63, westDiamond},
         {86, westDiamond},
         {92, still},
         {100, still}});
  cycle(out, "right-rise", {{0, below}, {8, below}, {14, still}, {86, still}, {92, below}, {100, below}});
  cycle(out, "right-slide",
        {{0, hiddenRight},
         {8, hiddenRight},
         {14, still},
         {86, still},
         {92, hiddenRight},
         {100, hiddenRight}});
  cycle(out, "right-roll",
        {{0, diamond},
         {8, diamond},
         {14, {0, -1, 45}},
         {32, {0, -1, 45}},
         {37, {0, -1, 90}},
         {54, {0, -1, 90}},
         {60, {0, -1, 45}},
         {86, {0, -1, 45}},
         {92, diamond},
         {100, diamond}});
  cycle(out, "clock-lift",
        {{0, below}, {27, below}, {33, still}, {67, still}, {73, below}, {100, below}});
  cycle(out, "pendulum",
        {{0, {-1, 0}},
         {9, {-1, 0}},
         {32, {-5, 0}},
         {48, {-5, 0}},
         {70, {0, 0}},
         {84, {0, 0}},
         {100, {-1, 0}}});
  if (!out.flush())
    throw std::runtime_error("Motion output failed");
}
