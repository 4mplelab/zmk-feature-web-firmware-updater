import { CUSTOM_SETTINGS_SUBSYSTEM } from "../src/useFwSettings";

test("the custom settings subsystem is looked up by its registered name", () => {
  // zmk-feature-custom-settings: ZMK_RPC_CUSTOM_SUBSYSTEM(cormoran_custom_settings, ...) (one underscore)
  expect(CUSTOM_SETTINGS_SUBSYSTEM).toBe("cormoran_custom_settings");
});
