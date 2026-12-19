import { expect, it } from "vitest";
import { findNumbers } from "../src/lib/format";

it("finds every number, however the list is separated", () => {
  const two = ["08031234567", "+2348091234567"];
  for (const gap of ["\n", "\r\n", ",", ", ", "; ", " ", "\t"]) expect(findNumbers(two.join(gap))).toEqual(two);
  expect(findNumbers("0803 123 4567\n0803-123-4568")).toEqual(["0803 123 4567", "0803-123-4568"]);
  expect(findNumbers("name,phone,joined\nAda,0803 123 4567,2026-12-19\n\"Bo\",\"08031234568\"\nBad,12")).toEqual(["0803 123 4567", "08031234568", "Bad,12"]);
});
