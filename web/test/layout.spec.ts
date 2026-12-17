import { halvesOf, type LayoutKey } from "../src/layout";

const key = (
  width: number,
  height: number,
  x: number,
  y: number
): LayoutKey => ({ width, height, x, y, r: 0, rx: 0, ry: 0 });

test("a split keyboard's layout is cut at the gap between its halves (LisM)", () => {
  // LisM's physical layout (zmk-config-LisM boards/shields/lism/lism.dtsi): 5 + 5 columns, the halves 1 key apart.
  const rows = [0, 100, 200].flatMap((y) =>
    [0, 100, 200, 300, 400, 800, 900, 1000, 1100, 1200].map((x) =>
      key(100, 100, x, y)
    )
  );
  const bottom = [
    key(100, 100, 0, 300),
    key(100, 100, 100, 300),
    key(100, 100, 200, 300),
    key(80, 80, 310, 310),
    key(100, 100, 400, 300),
    key(100, 100, 500, 300),
    key(100, 100, 700, 300),
    key(100, 100, 800, 300),
    key(80, 80, 910, 310),
    key(100, 100, 1000, 300),
    key(100, 100, 1100, 300),
    key(100, 100, 1200, 300),
  ];
  const thumbs = [220, 310, 400, 820, 910, 1000].map((x) =>
    key(80, 50, x, 400)
  );
  const halves = halvesOf([...rows, ...bottom, ...thumbs]);
  expect(halves.left?.length).toBe(24);
  expect(halves.right?.length).toBe(24);
  expect(Math.max(...halves.left!.map((k) => k.x))).toBeLessThan(600);
  expect(Math.min(...halves.right!.map((k) => k.x))).toBeGreaterThanOrEqual(
    700
  );
});

test("keys without a gap are one board", () => {
  const keys = [0, 100, 200, 300].map((x) => key(100, 100, x, 0));
  expect(halvesOf(keys)).toEqual({ unibody: keys });
});
