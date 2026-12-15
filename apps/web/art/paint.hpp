#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include <webp/encode.h>

using Colour = uint32_t;
constexpr Colour ink = 0x181923, snow = 0xfffdf3, blue = 0x347ed6, sky = 0x78baff, honey = 0xffaf01,
                 orange = 0xff8204, coral = 0xff5229, red = 0xe33218, cherry = 0xb61d28, pine = 0x0b382f;
constexpr double tau = 6.283185307179586;
using namespace std::string_literals;

struct Surface {
  int w, h;
  std::vector<uint8_t> pixels;
  Surface(int width, int height) : w(width), h(height), pixels(4 * w * h) {}
  void rect(int x, int y, int width, int height, Colour c) {
    for (int j = std::max(0, y); j < std::min(h, y + height); ++j)
      for (int i = std::max(0, x); i < std::min(w, x + width); ++i) {
        const size_t k = 4 * (j * w + i);
        pixels[k] = c >> 16;
        pixels[k + 1] = c >> 8;
        pixels[k + 2] = c;
        pixels[k + 3] = 255;
      }
  }
  void dot(int x, int y, Colour c) { rect(x, y, 1, 1, c); }
  void oval(int x, int y, int rx, int ry, Colour c) {
    for (int j = -ry; j <= ry; ++j) {
      const int dx = std::round(rx * std::sqrt(1. - double(j * j) / (ry * ry)));
      rect(x - dx, y + j, 2 * dx + 1, 1, c);
    }
  }
  void line(int x, int y, int a, int b, Colour c, int size = 1) {
    const int n = std::max({1, std::abs(a - x), std::abs(b - y)});
    for (int i = 0; i <= n; ++i)
      rect(x + std::lround(double(a - x) * i / n), y + std::lround(double(b - y) * i / n), size, size, c);
  }
  void paste(const Surface &from, int x, int y, int scale = 1) {
    for (int j = 0; j < from.h; ++j)
      for (int i = 0; i < from.w; ++i) {
        const uint8_t *p = &from.pixels[4 * (j * from.w + i)];
        if (p[3])
          rect(x + scale * i, y + scale * j, scale, scale, (p[0] << 16) | (p[1] << 8) | p[2]);
      }
  }
  void save(const std::string &name) const {
    uint8_t *bytes = nullptr;
    auto n = WebPEncodeLosslessRGBA(pixels.data(), w, h, w * 4, &bytes);
    std::unique_ptr<uint8_t, decltype(&WebPFree)> guard(bytes, WebPFree);
    std::ofstream out("public/art/" + name + ".webp", std::ios::binary);
    if (!n || !out.write(reinterpret_cast<char *>(bytes), n).flush())
      throw std::runtime_error("Unable to write " + name);
    std::cout << name << "  " << w << "x" << h << "  " << n << " bytes\n";
  }
};

void ball(Surface &s, int x, int y, int r, double turn = 0) {
  s.oval(x, y, r, r, ink);
  s.oval(x, y, r - 1, r - 1, 0xa5bbd7);
  s.oval(x, y - 1, r - 1, r - 2, snow);
  for (int i = 0; i < 5; ++i) {
    const double theta = turn + i * tau / 5;
    int a = x + std::lround(.84 * r * std::cos(theta)), b = y + std::lround(.84 * r * std::sin(theta));
    int radius = std::max(1, r / 5);
    s.rect(a - radius, b - radius, radius * 2, radius * 2, ink);
    if (r > 8)
      s.line(x, y, a, b, 0x637189);
  }
  s.oval(x, y, std::max(1, r / 3), std::max(1, r / 3), ink);
}

Surface crest() {
  Surface q(12, 12);
  constexpr Colour stripes[] = {honey, orange, coral, red, cherry};
  for (int y = 0; y < 10; ++y) {
    int edge = y == 0 || y == 9 ? 2 : y == 1 || y == 8 ? 1 : 0;
    auto c = stripes[y / 2];
    q.rect(edge, y, 10 - edge * 2, 1, c);
    if (y > 2 && y < 7) {
      for (int x = 3; x < 7; ++x)
        q.pixels[(y * q.w + x) * 4 + 3] = 0;
    }
  }
  q.rect(5, 5, 2, 2, coral);
  q.rect(6, 6, 3, 3, red);
  q.rect(8, 8, 2, 2, cherry);
  q.rect(9, 9, 2, 2, cherry);
  return q;
}
