import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import {
  createGeoProvider,
  isValidCoordinate,
  type GeoPlace,
} from "../src/geo.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("免费反查：市 + 区拼成可读地点，同一坐标复用缓存", async () => {
  const calls: string[] = [];
  const provider = createGeoProvider({
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({
        city: "杭州市",
        locality: "西湖区",
        principalSubdivision: "浙江省",
        countryName: "中华人民共和国",
      });
    },
  });

  const place = await provider.reverse(30.259, 120.13);
  assert.equal(place.label, "杭州市 · 西湖区");
  assert.equal(place.city, "杭州市");
  assert.equal(place.district, "西湖区");
  assert.equal(place.source, "bigdatacloud");
  assert.match(calls[0], /localityLanguage=zh-Hans/);

  // 约 100 米的缓存格：同一栋楼不应该重复打第三方接口。
  const cached = await provider.reverse(30.2591, 120.1301);
  assert.equal(cached.label, place.label);
  assert.equal(calls.length, 1);
});

test("配置高德 key 后优先用高德，并按经度,纬度传参", async () => {
  const calls: string[] = [];
  const provider = createGeoProvider({
    amapKey: "test-amap-key",
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.startsWith("https://restapi.amap.com/")) {
        return jsonResponse({
          status: "1",
          regeocode: {
            formatted_address: "上海市黄浦区南京东路",
            addressComponent: {
              province: "上海市",
              city: "上海市",
              district: "黄浦区",
              country: "中国",
            },
          },
        });
      }
      throw new Error("不应该走到免费接口");
    },
  });

  const place = await provider.reverse(31.2304, 121.4737);
  assert.equal(place.label, "上海市黄浦区南京东路");
  assert.equal(place.source, "amap");
  const requestUrl = new URL(calls[0]);
  assert.equal(requestUrl.searchParams.get("key"), "test-amap-key");
  assert.equal(
    requestUrl.searchParams.get("location"),
    "121.473700,31.230400",
  );
});

test("高德 key 失效时自动退回免费接口", async () => {
  const calls: string[] = [];
  const provider = createGeoProvider({
    amapKey: "expired-key",
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.startsWith("https://restapi.amap.com/")) {
        return jsonResponse({ status: "0", info: "INVALID_USER_KEY" });
      }
      return jsonResponse({ city: "成都市", locality: "武侯区" });
    },
  });

  const place = await provider.reverse(30.5728, 104.0668);
  assert.equal(place.label, "成都市 · 武侯区");
  assert.equal(place.source, "bigdatacloud");
  assert.equal(calls.length, 2);
});

test("反查超时会中止请求并报错", async () => {
  const provider = createGeoProvider({
    timeoutMs: 20,
    fetchImpl: (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      }),
  });
  await assert.rejects(provider.reverse(31.2304, 121.4737), /定位服务/);
});

test("坐标校验覆盖边界值", () => {
  assert.equal(isValidCoordinate(31.2304, 121.4737), true);
  assert.equal(isValidCoordinate(-90, 180), true);
  assert.equal(isValidCoordinate(90.1, 0), false);
  assert.equal(isValidCoordinate(0, -180.1), false);
  assert.equal(isValidCoordinate(Number.NaN, 0), false);
});

// ---------- 接口层 ----------

let app: ReturnType<typeof createApp>;
let base = "";
let token = "";
let tmp = "";

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-geo-test-"));
  const place: GeoPlace = {
    label: "上海市 · 黄浦区",
    city: "上海市",
    district: "黄浦区",
    country: "中华人民共和国",
    source: "bigdatacloud",
  };
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    geo: {
      async reverse(latitude) {
        // 0,0 用来模拟第三方反查失败，验证接口不会把 500 泄漏出去。
        if (latitude === 0) throw new Error("provider down");
        return place;
      },
    },
  });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "13800000001", code: "123456" }),
  });
  assert.equal(login.status, 200);
  const data = (await login.json()) as { token: string };
  token = data.token;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("GET /api/geo/reverse 返回地点并校验登录", async () => {
  const response = await fetch(
    `${base}/api/geo/reverse?lat=31.2304&lng=121.4737`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(response.status, 200);
  const data = (await response.json()) as { place: GeoPlace };
  assert.equal(data.place.label, "上海市 · 黄浦区");

  const unauthorized = await fetch(
    `${base}/api/geo/reverse?lat=31.2304&lng=121.4737`,
  );
  assert.equal(unauthorized.status, 401);
});

test("GET /api/geo/reverse 拒绝缺失/非法坐标", async () => {
  for (const query of [
    "",
    "?lat=31.2",
    "?lat=abc&lng=121.4",
    "?lat=91&lng=121.4",
    "?lat=31.2&lng=181",
  ]) {
    const response = await fetch(`${base}/api/geo/reverse${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 400, `query: ${query}`);
  }
});

test("反查服务失败时返回 422，而不是 500", async () => {
  const response = await fetch(`${base}/api/geo/reverse?lat=0&lng=0`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 422);
  const data = (await response.json()) as { error: string };
  assert.match(data.error, /可手动填写/);
});
