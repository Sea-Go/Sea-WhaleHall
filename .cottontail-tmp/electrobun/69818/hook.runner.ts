import * as hookModule from "/Users/edy/Sea/Sea-WhaleHall/scripts/app-update-post-package.ts";

const maybeHook = hookModule.default;

if (typeof maybeHook === "function") {
  const result = maybeHook();
  if (result && typeof result.then === "function") {
    await result;
  }
}
