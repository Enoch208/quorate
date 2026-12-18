struct Vec {
  float x, y, z;
  Vec operator+(Vec v) const { return {x + v.x, y + v.y, z + v.z}; }
  Vec operator*(float s) const { return {x * s, y * s, z * s}; }
};

float dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec unit(Vec v) { return v * (1.f / std::sqrt(dot(v, v))); }

struct Football {
  std::array<Vec, 32> panels;

  explicit Football(float t) {
    float spin = t / 5 + .31f;
    panels[0] = {0, 1, 0};
    panels[1] = {0, -1, 0};
    for (int i = 0; i < 10; ++i) {
      float angle = i * tau / 10 + spin;
      panels[i + 2] = unit(Vec{2 * std::cos(angle), i % 2 ? -1.f : 1.f, 2 * std::sin(angle)});
    }
    int k = 12;
    for (int a = 0; a < 12; ++a)
      for (int b = a + 1; b < 12; ++b)
        for (int c = b + 1; c < 12; ++c) {
          Vec u = panels[a], v = panels[b], w = panels[c];
          if (dot(u, v) > 0 && dot(u, w) > 0 && dot(v, w) > 0)
            panels[k++] = unit(u + v + w);
        }
    for (int i = 0; i < 12; ++i) panels[i] = panels[i] * .9741f;
    for (auto &p : panels) {
      Vec v{p.x, .696707f * p.y - .717356f * p.z, .717356f * p.y + .696707f * p.z};
      p = {.921061f * v.x - .389418f * v.y, .389418f * v.x + .921061f * v.y, v.z};
    }
  }

  float texture(Vec n) const {
    float a = dot(n, panels[0]) / .9741f;
    float front = dot(n, panels[2]) / .9741f - a * .447214f;
    float side = dot(n, panels[4]) / .9741f - a * .447214f;
    float angle = std::atan2((side - front * .309017f) / .951057f, front);
    float u = (angle * 5 / tau + 3) * 440;
    float v = (1 + a) * 460;
    unsigned x = unsigned(u), y = unsigned(v);
    auto row = [=](unsigned r) {
      float left = noise(x % 440 + r * 440);
      return left + (noise((x + 1) % 440 + r * 440) - left) * (u - x);
    };
    return row(y) * (1 - (v - y)) + row(y + 1) * (v - y) - .5f;
  }

  RGB leather(float x, float y, float light, float distance) const {
    float u = x / 1.32f, v = std::sqrt(1 - u * u) - (y - horizon(x)) / .67f;
    float z = std::sqrt(std::max(0.f, 1 - u * u - v * v));
    Vec n{u, v, z};
    float best = -1, next = -1;
    int face = 0, neighbour = 0;
    for (int i = 0; i < 32; ++i) {
      float d = dot(n, panels[i]);
      if (d > best) {
        next = best;
        neighbour = face;
        best = d;
        face = i;
      } else if (d > next) {
        next = d;
        neighbour = i;
      }
    }
    float s = best - next;
    float gap = bell(s * 210);
    float bevel = bell((s - .008f) * 180);
    float lip = dot(panels[neighbour] + panels[face] * -1, Vec{light, 1, -.62f});
    float rim = bell(z * 2.2f);
    float gloss = bell((z - .28f) * 4.f) * (.44f + .56f * distance);
    RGB tint = RGB{49, 75, 151} * (1 - distance) + RGB{143, 105, 80} * distance;
    RGB fill = RGB{13, 17, 31} + RGB{18, 24, 46} * (1 - z * .9f) + tint * (.2f * rim + .28f * gloss);
    float grain = texture(n);
    float leather = (face < 12 ? .44f : 1.06f) + (.12f + .35f * gloss) * grain;
    float stitch = (.52f + 1.6f * gloss) * clip(.25f + lip) * bevel;
    return fill * (leather * (1 - gap * .81f - .18f * bell(s * 62))) + tint * (.48f * stitch);
  }
};
