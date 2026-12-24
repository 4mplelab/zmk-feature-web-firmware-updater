import { render, screen, fireEvent, act } from "@testing-library/react";
import App, { Compare } from "../src/App";
import { upToDate } from "../src/core/web-firmware-updater";

test("the demo: both halves, the newest version, and an update to the end", async () => {
  jest.useFakeTimers();
  render(<App />);
  fireEvent.click(
    screen.getByText(/キーボードなしで試す|Try without a keyboard/)
  );
  expect(screen.getByText("v1.0.0")).toBeInTheDocument();
  expect(screen.getByText("v0.9.0")).toBeInTheDocument();
  // The halves differ: a warning (yellow), not an error.
  expect(
    screen.getByText(/左右の版が違います|different versions/).className
  ).toContain("warn");
  expect(screen.getByText("v1.1.0")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: /^最新にする$|^Update$/ })
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^更新する$|^Start the update$/ })
  );
  // As a self-update version: the other half through the connected one, nothing to pick, no cable change.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByText(/無線で送っています|wirelessly/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /許可して|Allow/ })).toBeNull();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(12000);
  });
  expect(
    screen.getByText(/v1.1.0にしました|Updated to v1.1.0/)
  ).toBeInTheDocument();
  jest.useRealTimers();
});

test("the update asks first, and starts nothing when it is cancelled", async () => {
  jest.useFakeTimers();
  render(<App />);
  fireEvent.click(
    screen.getByText(/キーボードなしで試す|Try without a keyboard/)
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^最新にする$|^Update$/ })
  );
  expect(
    screen.getByText(/v1.1.0 に更新しますか？|firmware to v1.1.0\?/)
  ).toBeInTheDocument();
  expect(
    screen.getByText(/USB ケーブルを抜かないで|unplug the USB cable/)
  ).toBeInTheDocument();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000);
  });
  expect(screen.queryByText(/無線で送っています|wirelessly/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^やめる$|^Cancel$/ }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  jest.useRealTimers();
});

test("erasing the settings asks first", () => {
  render(<App />);
  fireEvent.click(
    screen.getByText(/キーボードなしで試す|Try without a keyboard/)
  );
  fireEvent.click(
    screen.getByText(
      /設定をすべて消して最新にする|Erase all settings and update/
    )
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: /^設定を消して最新にする$|^Erase and update$/,
    })
  );
  expect(
    screen.getByText(
      /設定を消して最新にしますか？|Erase the settings and update\?/
    )
  ).toBeInTheDocument();
});

test("the update goes on when the keyboard's screen goes away (the connected half reboots)", async () => {
  jest.useFakeTimers();
  render(<App />);
  fireEvent.click(
    screen.getByText(/キーボードなしで試す|Try without a keyboard/)
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^最新にする$|^Update$/ })
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^更新する$|^Start the update$/ })
  );
  // As when the connection ends: the keyboard's screen is gone.
  fireEvent.click(screen.getByRole("button", { name: /^切断$|^Disconnect$/ }));
  expect(screen.queryByText("v0.9.0")).toBeNull();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByText(/無線で送っています|wirelessly/)).toBeInTheDocument();
  jest.useRealTimers();
});

test("the button pressed again behind the open update: the update on the screen stays the one that runs", async () => {
  jest.useFakeTimers();
  render(<App />);
  fireEvent.click(
    screen.getByText(/キーボードなしで試す|Try without a keyboard/)
  );
  // It keeps the focus behind the update, so Enter or Space presses it again.
  const button = screen.getByRole("button", { name: /^最新にする$|^Update$/ });
  fireEvent.click(button);
  fireEvent.click(
    screen.getByRole("button", { name: /^更新する$|^Start the update$/ })
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
  fireEvent.click(button);
  fireEvent.click(
    screen.getByRole("button", { name: /^更新する$|^Start the update$/ })
  );
  expect(screen.getByText(/無線で送っています|wirelessly/)).toBeInTheDocument();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(14000);
  });
  expect(
    screen.getByText(/v1.1.0にしました|Updated to v1.1.0/)
  ).toBeInTheDocument();
  jest.useRealTimers();
});

test("the other half's version: a warning only when the central should have relayed it", () => {
  const right = (relay?: boolean) => ({
    side: "right" as const,
    version: "v1",
    compat: 1,
    source: 0,
    ...(relay === undefined ? {} : { relay }),
  });
  const shown = (relay?: boolean) => {
    const { container, unmount } = render(
      <Compare halves={[right(relay)]} central={right(relay)} other="left" />
    );
    const p = container.querySelector("p");
    const out = {
      warn: !!p?.classList.contains("warn"),
      text: p?.textContent ?? "",
    };
    unmount();
    return out;
  };
  expect(shown(true).warn).toBe(true);
  expect(shown(undefined).warn).toBe(true); // an older firmware: as before
  expect(shown(false).warn).toBe(false);
  expect(shown(false).text).toMatch(/USB/);
});

test("up to date only when every half runs the newest version", () => {
  const half = (
    side: "left" | "right" | "unibody",
    version: string,
    source: number
  ) => ({
    side,
    version,
    compat: 1,
    source,
  });
  const both = [half("right", "v2", 0), half("left", "v2", 1)];
  expect(upToDate(both, "v2", true)).toBe(true);
  expect(
    upToDate([half("right", "v2", 0), half("left", "v1", 1)], "v2", true)
  ).toBe(false);
  expect(upToDate([half("right", "v2", 0)], "v2", true)).toBe(false); // the other half unread
  expect(upToDate([half("unibody", "v2", 0)], "v2", false)).toBe(true);
  expect(upToDate(both, undefined, true)).toBe(false);
});
