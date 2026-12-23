import test from "node:test";
import assert from "node:assert/strict";
import { score, searchable } from "../src/ui/search-text.mjs";

const found = (query, ...fields) => score(query, fields.map(searchable)) > 0;

test("finds by name, path and method in any case", () => {
  assert.ok(found("login", "Login"));
  assert.ok(found("USERS/me", "Profile", "{{baseUrl}}/users/me"));
  assert.ok(found("post log", "Login", "/auth/login", "POST"));
  assert.ok(!found("delete log", "Login", "/auth/login", "POST"));
  assert.ok(!found("", "Login"));
});

test("spacing does not matter, in the query or in the name", () => {
  assert.ok(found("주문목록", "주문 목록 조회"));
  assert.ok(found("주문 목록", "주문목록조회"));
  assert.ok(found("order list", "OrderList"));
  assert.ok(found("orderlist", "order_list"));
});

test("Korean by first consonants, alone or mixed with syllables", () => {
  assert.ok(found("ㄹㄱㅇ", "로그인"));
  assert.ok(found("ㅈㅁㅁㄹ", "주문 목록"));
  assert.ok(found("ㄳ", "가사 검색"), "two consonants the keyboard joined");
  assert.ok(found("로ㄱㅇ", "로그인"));
  assert.ok(!found("ㄹㄱㅎ", "로그인"));
});

test("Korean still being typed keeps its match at every key press", () => {
  for (const typed of ["ㄹ", "로", "록", "로그", "로긍", "로그이", "로그인"]) assert.ok(found(typed, "로그인"), typed);
  assert.ok(found("과", "관리자"));
  assert.ok(!found("로그아", "로그인"));
});

test("decomposed Korean from file names matches", () => {
  assert.ok(found("로그인", "로그인".normalize("NFD")));
});

test("a better match scores higher", () => {
  const points = (query, ...fields) => score(query, fields.map(searchable));
  assert.ok(points("user", "User") > points("user", "User settings"));
  assert.ok(points("user", "User settings") > points("user", "List user"));
  assert.ok(points("user", "List user") > points("user", "Superuser"));
  assert.ok(points("user", "Superuser") > points("user", "Profile", "/user"), "a name counts more than an address");
});
