#pragma once
#include "paint.hpp"

Surface flag(double phase) {
  Surface s(16, 16);
  s.rect(3, 1, 1, 13, sky);
  s.rect(2, 1, 1, 13, 0xc1dcfa);
  s.rect(2, 13, 3, 2, sky);
  s.rect(1, 14, 5, 1, sky);
  s.dot(6, 14, 0xc1dcfa);
  for (int i = 0; i < 8; ++i) {
    int y = 1 + std::lround(.12 * i + .12 * i * std::sin(phase - .6 * i));
    const bool fold = i == 4 || i == 5;
    s.rect(4 + i, y, 1, 2, fold ? coral : orange);
    s.rect(4 + i, y + 2, 1, 2, fold ? red : coral);
    s.rect(4 + i, y + 4, 1, 2, fold ? cherry : red);
  }
  return s;
}

Surface mascot(double phase) {
  Surface s(16, 16);
  const int tail = std::lround(2 * std::sin(phase));
  s.rect(2, 15, 10, 1, ink);
  s.rect(4, 12, 7, 4, ink);
  s.rect(5, 7, 4, 5, ink);
  s.rect(6, 9, 4, 5, ink);
  s.line(10, 15, 13, 14, ink);
  s.line(13, 14, 14, 11, ink);
  s.line(14, 11, 13 + tail, 9, ink);
  s.rect(3, 4, 6, 4, ink);
  s.rect(3, 2, 1, 2, ink);
  s.rect(8, 2, 1, 2, ink);
  s.dot(4, 3, ink);
  s.dot(7, 3, ink);
  s.dot(2, 6, ink);
  s.dot(9, 6, ink);
  if (phase < 4.8 || phase > 5.25) {
    s.dot(4, 5, snow);
    s.dot(7, 5, snow);
  }
  s.dot(5, 6, 0xf2ae9d);
  s.rect(4, 8, 5, 1, coral);
  s.dot(6, 9, honey);
  s.line(9, 8, 11, 7 + tail / 2, red);
  s.dot(11, 8 + tail / 2, honey);
  return s;
}

Surface club(double phase) {
  Surface s(24, 24);
  s.rect(2, 13, 20, 11, red);
  s.rect(3, 14, 18, 10, orange);
  s.rect(1, 12, 22, 2, cherry);
  s.rect(3, 10, 18, 2, coral);
  for (int x : {4, 9, 14, 19})
    s.rect(x - 1, 10, 2, 4, red);
  s.rect(4, 6, 2, 5, cherry);
  s.rect(3, 5, 4, 2, red);
  for (int x : {4, 16}) {
    s.rect(x, 16, 4, 5, cherry);
    s.rect(x, 16, 3, 4, 0xffd364);
    s.rect(x, 18, 3, 1, orange);
    s.rect(x, 21, 4, 1, snow);
  }
  s.rect(9, 15, 6, 9, coral);
  s.rect(10, 16, 4, 8, 0x363851);
  s.rect(10, 16, 4, 2, sky);
  s.rect(11, 18, 1, 6, blue);
  s.rect(2, 23, 7, 1, cherry);
  s.rect(15, 23, 7, 1, cherry);
  s.rect(14, 3, 1, 7, ink);
  for (int i = 0; i < 6; ++i) {
    int y = 3 + std::lround(.15 * i * std::sin(phase - i * .6));
    s.rect(15 + i, y, 1, 3, coral);
    s.dot(15 + i, y, honey);
  }
  return s;
}

Surface tower(double phase) {
  Surface s(24, 24);
  constexpr auto navy = 0x17468d;
  s.rect(4, 14, 16, 10, navy);
  s.rect(5, 15, 14, 9, blue);
  s.rect(7, 5, 10, 10, navy);
  s.rect(8, 6, 8, 8, sky);
  for (int i : {6, 9, 12, 15})
    s.rect(i, 16, 2, 6, sky);
  s.oval(12, 10, 3, 3, snow);
  s.line(12, 10, 12, 8, navy);
  s.dot(13, 10, navy);
  s.rect(11, 0, 1, 6, navy);
  s.rect(12, 0, 3, 3, coral);
  s.rect(15, 1 + int(std::sin(phase) > .55), 2, 2, orange);
  return s;
}

Surface pendant(double phase) {
  Surface s(24, 24);
  s.rect(11, 0, 2, 8, coral);
  for (int i = 0; i < 3; ++i)
    s.rect(8 + i, 2 * i, 8 - 2 * i, 1, i % 2 ? orange : honey);
  s.rect(9, 6, 6, 2, red);
  ball(s, 12, 15, 6, phase);
  return s;
}

template <typename Draw> void strip(const std::string &name, int size, int count, Draw draw) {
  Surface frames(size * count, size);
  for (int i = 0; i < count; ++i)
    frames.paste(draw(tau * i / count), i * size, 0);
  frames.save(name);
}

Surface shirt(Colour body, Colour trim) {
  Surface s(16, 16);
  s.rect(3, 1, 10, 3, body);
  s.rect(2, 2, 12, 4, body);
  s.rect(1, 3, 14, 4, body);
  s.rect(4, 7, 8, 8, body);
  s.rect(1, 6, 3, 1, trim);
  s.rect(12, 6, 3, 1, trim);
  s.rect(4, 14, 8, 1, trim);
  s.rect(6, 1, 4, 1, snow);
  s.rect(7, 2, 2, 1, trim);
  s.rect(9, 5, 2, 2, snow);
  return s;
}

void sprites() {
  shirt(coral, cherry).save("kit");
  shirt(blue, 0x214893).save("away");
  shirt(0xdadad5, 0xadada6).save("spare");
  crest().save("quorate");
  strip("flag", 16, 12, flag);
  strip("cat", 16, 24, mascot);
  strip("club", 24, 12, club);
  strip("clock", 24, 12, tower);
  strip("pendant", 24, 12, pendant);
}
