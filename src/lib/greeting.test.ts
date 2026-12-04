import test from "node:test";
import assert from "node:assert/strict";
import { firstNameOf, formatGreeting, greetingForHour } from "./greeting";

test("greetingForHour maps morning, afternoon, and night accurately", () => {
  assert.equal(greetingForHour(5), "Bom dia");
  assert.equal(greetingForHour(11), "Bom dia");
  assert.equal(greetingForHour(12), "Boa tarde");
  assert.equal(greetingForHour(17), "Boa tarde");
  assert.equal(greetingForHour(18), "Boa noite");
  assert.equal(greetingForHour(23), "Boa noite");
  assert.equal(greetingForHour(0), "Boa noite");
  assert.equal(greetingForHour(4), "Boa noite");
});

test("firstNameOf extracts first name cleanly", () => {
  assert.equal(firstNameOf("Wender Silva"), "Wender");
  assert.equal(firstNameOf("  Maria Clara Oliveira "), "Maria");
  assert.equal(firstNameOf(""), "");
  assert.equal(firstNameOf(null), "");
});

test("formatGreeting combines period and first name cleanly", () => {
  assert.equal(formatGreeting("Wender Silva", 9), "Bom dia, Wender");
  assert.equal(formatGreeting("Ana Paula", 15), "Boa tarde, Ana");
  assert.equal(formatGreeting("Carlos", 20), "Boa noite, Carlos");
  assert.equal(formatGreeting(undefined, 10), "Bom dia");
});
