# Ride

**코스**(Course)는 저장된 HTTP 요청의 실행 순서이고, **Ride**는 그 코스를 실제로 실행하는 동작입니다.

로그인 → 사용자 조회 → 프로필 수정처럼 반복해서 검증할 흐름을 코스로 저장해 두고, 필요할 때 Ride하면 됩니다. 하나의 컬렉션에 여러 코스를 만들 수 있습니다.

## 코스 만들기

Ride 화면의 코스 선택기에서 현재 코스를 바꾸고 `새 코스`로 별도 실행 경로를 추가합니다.

각 코스는 다음 정보를 독립적으로 보관합니다.

- 코스 이름
- 엔드포인트 step 순서
- 실패 시 중단 여부

## 요청 넣기

`요청 넣기`를 누른 뒤 이름, 메서드, URL을 검색하고 결과를 클릭하거나 Enter를 누릅니다.

같은 엔드포인트를 여러 번 넣을 수 있으므로 다음과 같은 매크로형 코스를 만들 수 있습니다.

```text
POST Login
GET Current user
PATCH Profile
GET Current user
```

각 step 앞의 `+` 버튼으로 원하는 위치에 새 엔드포인트를 끼워 넣을 수도 있습니다.

## Ride 실행

`Ride 실행`을 누르면 선택한 코스의 모든 step을 위에서 아래로 실행합니다.

각 step은 HTTP 상태 코드가 400 미만이고 스크립트 오류가 없으면 PASS입니다. 하나라도 실패하면 Ride 결과는 FAIL입니다.

`실패 시 중단`을 켜면 첫 실패에서 실행을 멈춥니다. 직접 중지한 실행은 STOPPED로 표시합니다.

::: warning 저장된 요청을 사용합니다
Ride는 편집 중인 draft가 아니라 마지막으로 저장한 요청을 실행합니다. 실행 전에 <kbd>Cmd</kbd> + <kbd>S</kbd>로 저장하세요.
:::

## 터미널과 CI에서 Ride하기

앱을 켜지 않고 명령 하나로 같은 코스를 실행할 수 있습니다. 종료 코드와 JSON·JUnit 보고서를 쓰는 방법, GitHub Actions 예시는 [터미널과 CI](./cli.md)에 있습니다.

## MCP에서 코스 설정하고 Ride하기

[MCP](/guide/mcp)로 연결한 AI 도구도 코스를 만들고 실행할 수 있습니다. 하고 싶은 흐름을 말하면 순서와 변수 연결까지 만드는 `build_ride` 프롬프트도 있습니다.

- `list_courses`: 컬렉션의 코스 목록 조회
- `get_course`: 코스의 순서와 엔드포인트 확인
- `set_course`: 요청 ID 배열로 코스 생성/수정
- `delete_course`: 코스 삭제
- `ride_course`: 선택한 코스를 Ride

`set_course`의 `requestIds`는 순서를 그대로 보존하며 같은 요청 ID를 여러 번 넣을 수 있습니다.

## 요청 사이에서 값 넘기기

응답 추출이나 After Response 스크립트에서 저장한 Runtime Vars는 다음 step에서 사용할 수 있습니다.

```js
const body = res.json()
ctx.vars.set('accessToken', body.accessToken)
```

```text
Authorization: Bearer {{accessToken}}
```

## Mock Proxy로 Ride 실행

Ride 화면에서 **Mock Proxy를 통해 Ride 실행**을 켜면 같은 컬렉션에서 실행 중인 Mock Proxy로 요청을 보냅니다. <code v-pre>{{baseUrl}}</code>로 시작하는 요청과 Upstream에 일치하는 절대 URL을 지원하며, 다른 주소는 오류가 납니다. 저장한 요청의 URL은 바뀌지 않습니다.

Mock 시나리오가 있는 코스는 이 옵션을 꺼도 항상 Proxy를 거칩니다. MCP에서는 `set_course`의 `useMockProxy`로 켜고 끕니다.

## 코스의 Mock 시나리오

코스마다 `이 코스의 Mock 시나리오`를 지정할 수 있습니다. 시나리오가 지정된 코스를 Ride하면 로컬 Mock Proxy가 해당 프로필로 전환되고, Ride가 끝나면 기존 프로필로 돌아갑니다. 동일 컬렉션의 Mock 서버가 미리 실행 중이어야 하며 실행 중 다른 코스가 프로필을 바꾸는 것은 차단합니다.

MCP `set_course`의 `mockScenarioId`로도 같은 설정을 할 수 있습니다. 빈 문자열을 지정하면 코스가 Mock 서버의 현재 상태를 변경하지 않습니다.
