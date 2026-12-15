#include <webp/encode.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <vector>

constexpr int size = 1500;
constexpr float tau = 6.28318530718f;
struct Colour {
  float r, g, b;
  Colour operator+(Colour p) const { return {r + p.r, g + p.g, b + p.b}; }
  Colour operator*(float s) const { return {r * s, g * s, b * s}; }
};

float clip(float f) { return std::clamp(f, 0.f, 1.f); }
float shine(float d) { return std::exp(-d * d); }
std::uint8_t channel(float f) { return std::uint8_t(clip(f) * 255 + .5f); }

Colour prism(float a, float s, float gap) {
  Colour pearl{.96, .99, 1}, cobalt{.12, .29, .81}, ink{.036, .065, .29};
  Colour lilac{.55, .64, .97}, sky{.47, .8, 1};
  float curve = std::asin(std::clamp(s, -1.f, 1.f));
  float light = a * 2 + 2.2f * curve;
  float wave = .5f + .5f * std::sin(a * 3 + curve - .6f);
  float refraction = std::sin(light);
  float gloss = shine((refraction - .45f) * 3.8f);
  float caustic = shine((refraction + .67f) * 12);
  float grooves = std::sin(260 * a + curve * .9f);
  float glint = shine((s - .77f) * 90) + shine((s + .78f) * 120);
  float ridge = shine((s + .86f) * 13) + shine((s - .92f) * 17);
  float rim = shine((1 - std::abs(s)) * 110);
  Colour glass = ink * (.64f + .7f * wave) + cobalt * (.54f - .32f * refraction);
  glass = glass + lilac * (wave * .57f + .13f * grooves);
  if (a < tau / 5) glass = glass * .52f + sky * .68f;
  glass = glass * (.95f - .28f * ridge + .05f * grooves) + pearl * (.45f * gloss + .65f * glint);
  glass = glass + sky * (.31f * caustic + .32f * rim) + pearl * (.17f * ridge);
  return glass * (.7f + .3f * clip(gap * 30)) + pearl * (.81f * shine((gap - .009f) * 150));
}

int main() {
  std::vector<uint8_t> pixels(size * size * 4);
  for (int j = 0; j < size; ++j) {
    for (int i = 0; i < size; ++i) {
      float x = (i + .5f) / size * 2 - 1;
      float y = (j + .5f) / size * 2 - 1;
      float s = (std::sqrt(x * x + y * y) - .764f) / .164f;
      float a = std::atan2(x, -y);
      if (a < 0) a += tau;
      float gap = std::abs(std::remainder(a, tau / 10)) - .006f;
      if (gap < 0 || std::abs(s) > 1) continue;
      auto c = prism(a, s, gap);
      auto *out = pixels.data() + (size * j + i) * 4;
      out[0] = channel(c.r);
      out[1] = channel(c.g);
      out[2] = channel(c.b);
      out[3] = channel(std::min(gap * 550, (1 - std::abs(s)) * 120));
    }
  }
  uint8_t *data = nullptr;
  auto count = WebPEncodeRGBA(pixels.data(), size, size, 4 * size, 96, &data);
  if (!count) return 1;
  std::ofstream out("public/art/rebate.webp", std::ios::binary);
  out.write(reinterpret_cast<char *>(data), count);
  WebPFree(data);
  out.close();
  return out.good() ? 0 : 1;
}
