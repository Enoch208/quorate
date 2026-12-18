#include <webp/encode.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <future>
#include <vector>

constexpr int width = 1600, height = 1000, frames = 300;
constexpr float tau = 6.283185307f;
using Frame = std::vector<uint8_t>;

struct RGB {
  float r, g, b;
  RGB operator+(RGB v) const { return {r + v.r, g + v.g, b + v.b}; }
  RGB operator*(float s) const { return {r * s, g * s, b * s}; }
};

constexpr RGB night{10, 14, 28};
constexpr RGB rose{138, 108, 96}, blue{66, 87, 161}, sun{255, 212, 155};
constexpr RGB ice{154, 185, 255}, ivory{255, 250, 236};

float clip(float x) { return std::clamp(x, 0.f, 1.f); }
float bell(float t) { return std::exp(-t * t); }
float horizon(float x) { return .59f + .455f * (1 - std::sqrt(1 - x * x / 2.56f)); }
uint8_t byte(float v) { return static_cast<uint8_t>(std::clamp(v + .5f, 0.f, 255.f)); }

float noise(unsigned seed) {
  seed = (seed ^ (seed >> 16)) * 0x7feb352d;
  seed = (seed ^ (seed >> 15)) * 0x846ca68b;
  return float(seed ^ (seed >> 16)) / 4294967296.f;
}

#include "ball.hpp"

struct Orbit {
  Football football;
  float t, light, drift, fold;
  explicit Orbit(float phase) : football(phase), t(phase), light(.56f * std::sin(t + .95f)),
    drift(.15f * std::sin(t)), fold(.1f * std::cos(t)) {}
};

RGB atmosphere(float x, float y, float h, float dx, float distance, const Orbit &orbit) {
  float t = orbit.t;
  float v = .77f - y;
  float angle = std::atan2(x - .48f * orbit.light, v + .28f) + orbit.drift;
  float ribbon = 5 * angle + .38f * std::sin(6 * angle + t) + 1.5f * v;
  float streak = .5f + .5f * std::cos(3.1f * ribbon - t + .8f * std::sin(t + ribbon));
  float beams = .6f + .4f * std::sin(6 * ribbon + 2 * t);
  float density = .9f + .17f * std::cos(ribbon + 2 * t) + .34f * streak + .08f * beams;
  float amber = bell((x - orbit.light * .5f) * 1.4f) * bell(h * 3.3f);
  float sky = std::max(0.f, 1.f - h * 1.4f);
  float twilight = .85f * bell((x + orbit.fold) * 1.15f) + .12f;
  float silk = .55f + .45f * std::sin(3 * angle - t + y * 5);
  RGB scene = night + RGB{42, 44, 67} * (sky * twilight * density);
  scene = scene + blue * ((.06f + .31f * silk) * sky * density);
  scene = scene + rose * (amber * (.36f + .16f * density));
  scene = scene + RGB{91, 76, 84} * (bell(h * 11) * twilight * .57f);
  scene = scene + sun * (distance * (.16f * bell(h * 4) + .46f * bell(h * 15)));
  scene = scene + ivory * (.21f * bell(h * 72) * twilight);
  // Leave the rim fully lit. Keep the moving beams quieter behind the headline.
  float pocket = bell(x * .95f) * bell((y - .44f) * 9);
  return scene * (1 - .42f * pocket) + ice * (.045f * bell(dx * 5) * beams * sky);
}

RGB shade(float x, float y, const Orbit &orbit) {
  float h = horizon(x) - y;
  float dx = x - orbit.light;
  float distance = bell(dx * 3.45f);
  float falloff = bell(x * 1.15f);
  float edge = std::abs(h);
  RGB light = ice * (.7f - .38f * distance) + sun * (.16f + .75f * distance);
  RGB color = h > 0 ? atmosphere(x, y, h, dx, distance, orbit)
                     : orbit.football.leather(x, y, orbit.light, distance);
  float line = (.28f + .22f * falloff + .56f * distance) * bell(edge * 780);
  float scatter = (.05f + .15f * falloff + .34f * distance) * std::exp(-edge * 83);
  float flare = bell(dx * 13) * (bell(edge * 318) + bell(edge * 78) * .36f);
  float filament = bell(edge * 1040) * (.64f + .33f * falloff);
  return color + light * (scatter + line) + ivory * (flare + filament);
}

void stars(Frame &image, float t) {
  for (int i = 0; i < 580; i++) {
    float fx = width * noise(i * 7 + 1) + 6 * std::cos(t + i);
    float fy = height * .62f * noise(i * 7 + 2) + 3 * std::sin(t + i);
    float size = .4f + .66f * noise(i * 7 + 3);
    float intensity = (18 + 80 * std::pow(noise(i * 7 + 4), 4.f)) *
        (.68f + .32f * std::sin(t * 2 + i)) * clip(1 - fy / 610);
    for (int y = int(fy) - 2; y <= int(fy) + 2; y++)
      for (int x = int(fx) - 2; x <= int(fx) + 2; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        float energy = intensity * bell((x - fx) / size) * bell((y - fy) / size);
        auto out = image.data() + 3 * (width * y + x);
        for (int c = 0; c < 3; c++) out[c] = byte(out[c] + energy);
      }
  }
}

Frame render(int index) {
  Orbit orbit(tau * index / frames);
  Frame image(width * height * 3);
  for (int row = 0; row < height; row++) {
    for (int col = 0; col < width; col++) {
      int pixel = width * row + col;
      RGB color = shade((col + .5f) * 2 / width - 1, (row + .5f) / height, orbit);
      float grain = (noise(pixel + 9) - .5f) * 2.2f;
      auto out = image.data() + pixel * 3;
      out[0] = byte(color.r + grain);
      out[1] = byte(color.g + grain);
      out[2] = byte(color.b + grain);
    }
  }
  stars(image, orbit.t);
  return image;
}

bool poster(const Frame &image) {
  uint8_t *encoded = nullptr;
  auto size = WebPEncodeRGB(image.data(), width, height, width * 3, 94, &encoded);
  if (!size) return false;
  std::ofstream file("public/art/dawn.webp", std::ios::binary);
  file.write(reinterpret_cast<char *>(encoded), size);
  WebPFree(encoded);
  file.close();
  return file.good();
}

int main() {
  for (int i = 0; i < frames; i += 4) {
    std::array<std::future<Frame>, 4> batch;
    for (int j = 0; j < 4; j++) batch[j] = std::async(std::launch::async, render, i + j);
    for (int j = 0; j < 4; j++) {
      auto image = batch[j].get();
      if (i == 0 && j == 0 && !poster(image)) return 1;
      if (std::fwrite(image.data(), 1, image.size(), stdout) != image.size()) return 1;
    }
  }
}
