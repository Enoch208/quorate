#include "motion.hpp"
#include "scenes.hpp"

template <typename Draw> void sequence(const std::string &name, Draw draw) {
  constexpr int grid = 6;
  constexpr int count = grid * grid;
  Surface sheet(360 * grid, 240 * grid);
  for (int i = 0; i < count; ++i) {
    auto frame = draw(double(i) / (count - 1));
    sheet.paste(frame, i % grid * frame.w, i / grid * frame.h);
    if (i == count - 1)
      frame.save(name);
  }
  sheet.save(name + "-frames");
}

int main() {
  sprites();
  choreography();
  sequence("riverside", riverside);
  sequence("plan", [](double t) { return panel(t, {0x91daba, 0xa6eacb, 0x79cba5, 0x94dfc1}, 0); });
  sequence("limit", [](double t) { return panel(t, {0x91bff3, 0xafcffb, 0x78b5f6, 0x99c8fb}, 1); });
  sequence("returns", [](double t) { return panel(t, {0xffce49, 0xffda64, 0xffbf2b, 0xffcf55}, 2); });
}
