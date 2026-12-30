import { expect, it } from "vite-plus/test";
import { goBackInSheet } from "./sheetBack";

it("returns from the file to Files before leaving the sheet", () => {
  const history = ["chat", "Files", "file"];
  const panel = {
    canGoBack: () => history.length > 2,
    goBack: () => {
      history.pop();
    },
  };
  const popSheet = () => history.splice(1);
  expect(goBackInSheet(panel, popSheet)).toBe(true);
  expect(history.at(-1)).toBe("Files");
  expect(goBackInSheet(panel, popSheet)).toBe(true);
  expect(history.at(-1)).toBe("chat");
});
