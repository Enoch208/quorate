#pragma once
#include "sprites.hpp"

struct Sequence {
  uint32_t seed = 8176;
  int next(int count) {
    seed = 1664525u * seed + 1013904223u;
    return (seed >> 8) % count;
  }
};

void floodlight(Surface &s, int x, int y) {
  s.rect(x - 1, y, 3, 105, ink);
  s.rect(x, y, 1, 105, 0x514267);
  s.rect(x - 11, y - 5, 23, 11, ink);
  for (int a = -9; a <= 9; a += 4)
    for (int b = -3; b <= 3; b += 4)
      s.rect(x + a, y + b, 2, 3, 0xfff9cd);
  s.line(x - 8, y + 6, x, y + 15, ink);
  s.line(x + 8, y + 6, x, y + 15, ink);
  s.dot(x, y - 7, red);
}

double progress(double time, double start, double end) {
  const double t = std::clamp((time - start) / (end - start), 0., 1.);
  return t * t * (3 - 2 * t);
}

int lift(double t, int height) { return std::lround(height * (1 - t) * (1 - t)); }

Surface riverside(double time) {
  Surface s(360, 240);
  Sequence rng;
  constexpr Colour sunset[] = {0x4b4484, 0x704b93, 0x855491, 0xac6088, 0xd96d7e,
                               0xf5826b, 0xff9554, 0xffad51, 0xffc55e, 0xffda81};
  for (int i = 0; i < 10; ++i)
    s.rect(0, i * 15, 360, 15, sunset[i]);
  for (int i = 0; i < 36; ++i) {
    int x = rng.next(360), y = 6 + rng.next(99), w = rng.next(60) + 9;
    s.rect(x, y, w, 2, sunset[y / 15 + 1]);
    s.rect(x + w / 4, y - 3, w / 2, 3, sunset[y / 15 + 1]);
    s.rect(x - 8, y + 4, w / 3, 1, sunset[y / 15 + 2]);
  }
  int sun = 51 + std::lround(time * 57);
  s.oval(226, sun, 29, 29, 0xffec9c);
  for (int i = 0; i < 4; ++i)
    s.rect(185, sun + 6 + i * 6, 88, i + 1, sunset[(sun + 6 + i * 6) / 15]);
  for (int i = 0; i < 7; ++i) {
    int x = 114 + rng.next(66) - lift(time, 90),
        y = 40 + rng.next(26) + std::lround(5 * std::sin(7 * time + i));
    s.line(x, y, x + 3, y + 2, ink);
    s.line(x + 3, y + 2, x + 6, y, ink);
  }
  for (int row = 0; row < 2; ++row) {
    int x = -1;
    while (x < 360) {
      int h = rng.next(25) + 10 + (row == 0 ? 18 : 0), w = 7 + rng.next(12);
      const auto wall = row == 0 ? 0x96536d : 0x523e60;
      s.rect(x, 157 - h, w, h, wall);
      s.rect(x + 3, 152 - h, w - 6, 6, wall);
      for (int i = 0; i < 6; ++i)
        s.rect(x + 1 + rng.next(w - 2), 158 - h + rng.next(h - 2), 2, 2, 0xf49160);
      x += w + 1;
    }
  }
  for (int i = 0; i < 100; ++i) {
    int x = rng.next(360), y = 136 + rng.next(28);
    s.oval(x, y, 5 + rng.next(10), 6 + rng.next(9), 0x243046);
    s.oval(x, y + 5, 6, 8, 0x173338);
  }
  for (int x : {32, 117, 270, 323})
    floodlight(s, x, x == 32 || x == 323 ? 52 : 94);
  s.rect(0, 153, 360, 14, 0x202137);
  for (int x = 0; x < 360; x += 9)
    s.rect(x, 155, 8, 5, rng.next(3) ? 0xe0472b : honey);
  s.rect(0, 162, 360, 78, 0x147059);
  for (int y = 162; y < 240; ++y) {
    int h = y - 162;
    double gap = 17 + h * .46;
    for (int i = -16; i < 16; i += 2)
      s.rect(std::round(180 + i * gap), y, std::ceil(gap), 1, 0x1c8163);
  }
  for (int i = 0; i < 530; ++i)
    s.rect(rng.next(360), 163 + rng.next(77), 1 + rng.next(3), 1, 0x11674e);
  s.rect(0, 171, 360, 1, 0xaadab5);
  s.line(181, 171, 102, 240, snow, 2);
  for (int i = 0; i < 360; ++i)
    s.rect(154 + std::lround(52 * std::cos(i * tau / 360)),
           196 + std::lround(10 * std::sin(i * tau / 360)), 3, 1, snow);
  for (int x = 249; x <= 321; x += 4)
    s.rect(x, 140, 1, 32, 0x7b9690);
  for (int y = 141; y <= 170; y += 4)
    s.rect(249, y, 72, 1, 0x72968e);
  s.rect(248, 139, 74, 2, snow);
  s.rect(248, 139, 2, 33, snow);
  s.rect(320, 139, 2, 33, snow);
  double t = progress(time, 0, .96);
  const int x = 18 + std::lround(109 * t);
  double hop = t < .64 ? t / .64 : (t - .64) / .36;
  int bounce = std::lround(4 * hop * (1 - hop) * (t < .64 ? 51 : 13));
  s.oval(x - 3, 224, 22 - bounce / 5, 3, 0x0c5144);
  ball(s, x, 211 - bounce, 13, .1 - (1 - t) * 8.38);
  return s;
}

void coin(Surface &s, int x, int y, int r) {
  s.oval(x, y + 3, r, r, 0x9c4429);
  s.oval(x, y, r, r, orange);
  s.oval(x, y - 2, r - 1, r - 1, 0xffee98);
  s.oval(x, y, r - 3, r - 3, honey);
  s.oval(x, y, r - 6, r - 6, 0xffcf49);
  s.paste(crest(), x - 5, y - 5);
}

Surface panel(double time, std::array<Colour, 4> palette, int scene) {
  Surface s(360, 240);
  Sequence rng;
  for (int y = 0; y < 240; y += 24)
    for (int x = 0; x < 360; x += 24) {
      s.rect(x, y, 24, 24, palette[rng.next(4)]);
      s.rect(x, y, 24, 1, palette[0]);
      s.rect(x, y, 1, 24, palette[0]);
    }
  const Colour white = 0xfffbef;
  if (scene == 0) {
    s.rect(47, 36, 266, 170, 0x194639);
    s.rect(43, 32, 266, 170, 0xab643b);
    s.rect(47, 36, 258, 162, 0x22694e);
    s.rect(175, 43, 2, 148, 0xa8e4b0);
    s.oval(176, 117, 26, 26, 0xa8e4b0);
    s.oval(176, 117, 24, 24, 0x22694e);
    s.oval(176, 117, 2, 2, white);
    for (int side : {0, 1}) {
      int edge = side ? 296 : 55;
      s.rect(edge, 44, 2, 148, white);
      s.rect(side ? 268 : 55, 82, 31, 70, white);
      s.rect(side ? 270 : 57, 84, 27, 66, 0x22694e);
      for (auto [x, y] : {std::pair{73, 117}, {111, 74}, {111, 157}, {147, 96}, {147, 141}}) {
        if (side)
          x = 352 - x;
        const double delay = .003 * (side ? 300 - x : x - 52) + (y > 120 ? .08 : 0);
        const int shift = lift(progress(time, delay, delay + .49), 67);
        x += side ? shift : -shift;
        s.oval(x + 2, y + 3, 11, 11, 0x13402c);
        s.oval(x, y, 11, 11, white);
        s.oval(x, y, 9, 9, side ? blue : coral);
        s.oval(x - 2, y - 3, 4, 3, side ? sky : orange);
      }
    }
    s.rect(55, 43, 243, 2, white);
    s.rect(55, 190, 243, 2, white);
    const double pass = progress(time, .14, .92);
    ball(s, 178, 84 + std::lround(86 * (1 - pass)), 9, 9 * pass);
    s.paste(flag(2 + time * tau), 277, 3, 3);
    s.paste(mascot(2 + time * tau), 31, 166 + lift(progress(time, .18, .7), 76), 3);
  } else if (scene == 1) {
    s.rect(115, 79, 146, 107, 0x2151a0);
    s.rect(110, 73, 146, 107, white);
    s.rect(110, 73, 146, 23, ink);
    s.rect(118, 81, 7, 7, coral);
    s.rect(130, 81, 7, 7, honey);
    for (int x = 126; x < 233; x += 18)
      s.rect(x, 123, 10, 10, 0x93bfff);
    s.rect(125, 144, 74, 6, 0x4267ac);
    s.rect(125, 155, 44, 4, 0xafcdf1);
    int up = lift(progress(time, .48, .78), 33);
    s.rect(207, 101 - up, 54, 61, 0x12244a);
    s.rect(215, 110 - up, 38, 42, sky);
    s.rect(196, 128, 75, 54, cherry);
    s.rect(196, 123, 75, 54, orange);
    s.rect(196, 123, 75, 7, 0xffbc38);
    s.oval(233, 147, 7, 7, ink);
    s.rect(230, 148, 7, 15, ink);
    coin(s, 105, 170 - lift(progress(time, 0, .62), 142), 21);
    coin(s, 85, 104 - lift(progress(time, .22, .86), 125), 13);
    if (time > .73 && time < .97) {
      int d = std::lround((time - .73) * 46);
      s.line(272 + d, 123, 280 + d, 118, white, 3);
      s.line(258, 93 - d, 258, 85 - d, white, 3);
      s.line(268 + d, 104 - d, 275 + d, 97 - d, white, 3);
    }
  } else {
    s.rect(127, 33, 122, 174, 0xc66519);
    s.rect(122, 28, 122, 174, white);
    for (int x = 122; x < 244; x += 12) {
      s.rect(x, 24, 6, 4, white);
      s.rect(x + 6, 202, 6, 4, white);
    }
    s.paste(crest(), 166, 41, 3);
    for (int y : {93, 106, 119, 132}) {
      s.rect(136, y, 50, 4, 0x858fa5);
      s.rect(207, y, 23, 4, ink);
    }
    for (int x = 136; x < 230; x += 6)
      s.rect(x, 148, 3, 1, ink);
    for (int x = 136; x < 225; x += 4)
      s.rect(x, 165, 1 + rng.next(3), 16, ink);
    for (int i = 0; i < 4; ++i)
      coin(s, 102, 175 - i * 6 - lift(progress(time, .12 * i, .12 * i + .43), 205), 24);
    coin(s, 239 + lift(progress(time, .11, .77), 96), 102 - std::lround(34 * std::sin(time * tau / 2)),
         32);
    coin(s, 270 + lift(progress(time, .27, .96), 112), 53, 15);
    s.line(265, 184, 291, 159, pine, 6);
    s.rect(260, 163, 6, 28, pine);
    s.rect(261, 185, 28, 6, pine);
  }
  return s;
}
