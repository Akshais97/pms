import { NextRequest, NextResponse } from "next/server";
import { expect, test } from "vitest";
import { ACCESS_COOKIE, clearRefreshCookie, readRefreshCookie, REFRESH_COOKIE, SESSION_REFRESH_COOKIE, writeSessionCookies } from "@/lib/server/auth";

const url = "https://portal.example.test/";
const session = { access: "access", refresh: "refresh", expiresIn: 3600 };

test.each([false, true])("session renewal preserves the remember choice (%s)", remember => {
  const request = new NextRequest(url);
  const login = NextResponse.json({});
  clearRefreshCookie(login, request, !remember);
  writeSessionCookies(login, request, session, remember);

  const name = remember ? REFRESH_COOKIE : SESSION_REFRESH_COOKIE;
  const opposite = remember ? SESSION_REFRESH_COOKIE : REFRESH_COOKIE;
  expect(login.cookies.get(opposite)?.maxAge).toBe(0);
  expect(login.cookies.get(ACCESS_COOKIE)?.maxAge).toBe(remember ? 3600 : undefined);
  expect(login.cookies.get(name)).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
  expect(login.cookies.get(name)?.maxAge).toBe(remember ? 14 * 86400 : undefined);

  const renewalRequest = new NextRequest(url, { headers: { cookie: `${name}=${session.refresh}` } });
  const current = readRefreshCookie(renewalRequest.cookies);
  expect(current).toEqual({ token: session.refresh, remember });

  const renewal = NextResponse.json({});
  writeSessionCookies(renewal, renewalRequest, { ...session, refresh: "rotated" }, current!.remember);
  expect(renewal.cookies.get(name)?.value).toBe("rotated");
  expect(renewal.cookies.get(name)?.maxAge).toBe(login.cookies.get(name)?.maxAge);
  expect(renewal.cookies.has(opposite)).toBe(false);
});
