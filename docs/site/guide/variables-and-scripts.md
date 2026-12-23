---
title: API 요청에 환경변수와 스크립트 쓰기
description: dev, staging, prod마다 다른 값을 환경변수로 나누고, .env 파일을 연결하고, 요청 전과 응답 후에 스크립트를 실행하는 방법이에요.
---

# Environment와 Vars

Free Rider는 바뀌는 실행 환경과 실행 중 상태를 분리합니다.

## Environment와 Vars 차이

| 종류 | 용도 | Script API |
| --- | --- | --- |
| Environment | dev / staging / prod처럼 실행 환경에 따라 바뀌는 읽기 전용 값 | `ctx.env.get("KEY")` |
| Vars | 컬렉션·폴더·요청 범위 값과 실행 중 캡처한 값 | `ctx.vars.get/set/delete("KEY")` |

요청에서는 다음처럼 사용합니다.

```text
{{BASE_URL}}/v1/users/{{userId}}
```

변수 이름은 대소문자를 구분합니다.

## 변수 우선순위

낮은 우선순위부터 다음 순서로 합쳐집니다.

1. 컬렉션 / 폴더 기본값
2. 선택한 Environment
3. 요청별 Vars
4. 실행 중 Vars

실행 중 Vars는 같은 컬렉션과 Environment에서 다음 요청으로 이어지며 앱을 종료하거나 `꺼낸 토큰 지우기`를 누르면 사라집니다.

## 환경변수 잠시 끄기

환경변수 화면에서 변수 앞의 체크를 끄면 값은 남고 요청에는 쓰이지 않습니다. 지우지 않고 값 없이 보내 보고 싶을 때 씁니다. 연결한 `.env` 파일의 변수도 끌 수 있으며 파일 내용은 바뀌지 않습니다.

요청이 꺼 둔 변수를 쓰면 요청을 보내지 않고 어느 환경에서 무엇을 꺼 두었는지 알려 줍니다. 컬렉션이나 요청에 같은 이름의 값이 있으면 그 값을 쓰고, `Console` 탭에 꺼 둔 변수 이름을 남깁니다. 스크립트에서 `ctx.env.get`으로 읽으면 값이 없는 것으로 나옵니다.

끈 상태는 이 컴퓨터에만 저장되며 Git으로 공유되지 않습니다. 0.38 이하 버전에서 같은 작업 공간을 열면 꺼 둔 변수도 요청에 쓰입니다.

## `.env` 파일 연결

환경 화면에서 여러 Environment를 만들거나 `.env` 파일을 연결할 수 있습니다.

연결한 파일은 원문을 편집한 뒤 `편집 내용 적용` 또는 `파일 저장`을 사용합니다. `다시 읽기`는 디스크의 최신 내용을 불러옵니다.

파일이 Free Rider 밖에서 바뀌었다면 실수로 덮어쓰지 않도록 저장을 차단합니다. 먼저 다시 읽어 변경 내용을 확인하세요.

## 컬렉션 Interceptors

왼쪽 메뉴의 `Scripts`나 컬렉션 개요의 `Interceptors 설정`에서 활성화합니다. 설정은 해당 컬렉션에만 적용되며 Ride는 시작할 때의 Interceptor 설정을 끝까지 씁니다.

### Before Request 예시

```js
const token = ctx.vars.get('accessToken')

if (token) {
  req.headers.set('Authorization', 'Bearer ' + token)
}

req.headers.set('X-Environment', ctx.env.get('ENV'))
```

Before Request에서 바꾼 `req.method`, `req.url`, `req.body`, `req.headers`는 실제 전송 요청에 반영됩니다.

### After Response 예시

```js
if (req.url.includes('/login') && res.status === 200) {
  ctx.vars.set('accessToken', res.json().accessToken)
}

ctx.log('HTTP', res.status)
```

Environment는 읽기 전용입니다. Vars만 `set`과 `delete`로 변경할 수 있습니다.

자세한 메서드와 실행 제한은 [Script API Reference](/reference/script-api)를 참고하세요.
