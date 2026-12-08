import { beforeEach, expect, test } from "vitest";
import { loginBlocked, loginRetryAfterMs, loginFailed, loginSucceeded, resetLoginGuard, MAX_POR_EMAIL } from "@/lib/login-guard";

// Auditoria geral de 30/11/2026: login com freio para tentativa de senha em massa.
beforeEach(() => resetLoginGuard());
test("bloqueia o e-mail depois de várias senhas erradas e libera depois de 15 minutos", () => {
  const t = 1_000_000;
  for (let i = 0; i < MAX_POR_EMAIL; i++) loginFailed("a@x.com", "1.1.1.1", t);
  expect(loginBlocked("a@x.com", "2.2.2.2", t)).toBe(true);
  expect(loginBlocked("b@x.com", "2.2.2.2", t)).toBe(false);
  expect(loginBlocked("a@x.com", "2.2.2.2", t + 16 * 60_000)).toBe(false);
});
test("acertar a senha zera as falhas do e-mail", () => {
  for (let i = 0; i < MAX_POR_EMAIL - 1; i++) loginFailed("a@x.com", "", 1);
  loginSucceeded("a@x.com");
  loginFailed("a@x.com", "", 2);
  expect(loginBlocked("a@x.com", "", 3)).toBe(false);
});

test("o bloqueio é progressivo: a espera dobra a cada nova falha, até 15 minutos", () => {
  const t = 1_000_000;
  for (let i = 0; i < MAX_POR_EMAIL; i++) loginFailed("p@x.com", "", t);
  expect(loginRetryAfterMs("p@x.com", "", t)).toBe(60_000);
  loginFailed("p@x.com", "", t);
  expect(loginRetryAfterMs("p@x.com", "", t)).toBe(120_000);
  expect(loginRetryAfterMs("p@x.com", "", t + 121_000)).toBe(0);
  for (let i = 0; i < 10; i++) loginFailed("p@x.com", "", t);
  expect(loginRetryAfterMs("p@x.com", "", t)).toBe(15 * 60_000);
});
