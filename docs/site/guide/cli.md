# 터미널과 CI에서 Ride 실행

저장한 [코스](./collection-runner.md)를 앱 없이 실행합니다. 화면이 없는 Linux에서도 돌아가고, 요청을 만들고 보내고 판정하는 코드는 앱과 같습니다.

## 실행하기

Node.js 22.12 이상이 필요합니다. 설치하지 않고 `npx`로 바로 실행합니다.

```sh
npx --yes https://github.com/dohyeon-kr/free-rider/releases/download/vX.Y.Z/free-rider-cli.tgz \
  run open-api.collection.json --ride "주문 흐름" --env CI --env-var baseUrl=https://staging.example.com
```

`vX.Y.Z`는 [릴리즈](https://github.com/dohyeon-kr/free-rider/releases)에서 `free-rider-cli.tgz`가 있는 버전으로 바꿉니다. 버전을 적어 두면 앱이 새로 나와도 CI 결과가 갑자기 바뀌지 않습니다. 필요한 라이브러리가 파일 안에 들어 있어서 npm에서 따로 받는 것은 없습니다.

받은 파일이 맞는지 확인하려면 같은 릴리즈의 `SHA256SUMS-cli.txt`와 한 폴더에 두고 `sha256sum -c SHA256SUMS-cli.txt`를 실행합니다.

```text
Ride: 주문 흐름
컬렉션 Shop · 환경 CI

  ✓ 1. 로그인  POST  200 74 ms
  ✗ 2. 주문하기  POST  500 18 ms
     │ https://staging.example.com/orders
     │ HTTP 500 Internal Server Error
     │ {"error":"database is down"}
  - 3. 주문 목록  GET  실행하지 않음

실패  3단계 가운데 통과 1 · 실패 1 · 실행 안 함 1 · 176 ms
```

## 컬렉션 파일

[Git 연동](./git.md)으로 저장한 `open-api.collection.json`이나 **Export**로 저장한 파일을 씁니다. 폴더를 적으면 그 안의 `open-api.collection.json`을 찾습니다.

이 파일에는 환경변수의 이름만 있고 값은 없습니다. 요청이나 Auth에 직접 적은 비밀값도 빠져 있습니다. 그래서 필요한 값을 실행할 때 넣어야 합니다. 비밀값은 <code v-pre>{{password}}</code>처럼 변수로 적어 두세요.

## 옵션

| 옵션 | 뜻 |
| --- | --- |
| `--ride <이름>` | 실행할 코스. 코스가 하나면 생략할 수 있습니다. |
| `-e`, `--env <이름>` | 환경. 생략하면 컬렉션의 기본 환경을 씁니다. |
| `--env-var <이름=값>` | 변수 값. 여러 번 쓸 수 있습니다. |
| `--vars-file <경로>` | 변수 값을 `.env` 파일에서 읽습니다. |
| `--file <필드=경로>` | Multipart 요청에 붙일 파일. 요청마다 다르면 `요청 이름/필드=경로`로 적습니다. |
| `--reporter-json <경로>` | 결과를 JSON으로 저장합니다. |
| `--reporter-junit <경로>` | 결과를 JUnit XML로 저장합니다. |
| `--lang <ko\|en>` | 출력 언어. 생략하면 시스템 언어를 따릅니다. |
| `--no-color` | 색 없이 출력합니다. |

보고서 경로에 `-`를 적으면 표준 출력으로 보내고, 사람이 읽는 결과는 표준 오류로 옮깁니다. 종료 코드가 `2`이면 보고서를 만들지 않습니다.

| 종료 코드 | 뜻 |
| --- | --- |
| `0` | 모두 통과 |
| `1` | 실패한 단계가 있거나 중간에 멈춤 |
| `2` | 명령이나 설정이 잘못돼서 아무것도 보내지 않음 |

판정 기준은 [앱의 Ride](./collection-runner.md#ride-실행)와 같습니다. 상태 코드가 400 미만이고 스크립트 오류가 없으면 통과입니다.

## 비밀값 {#secrets}

비밀값은 이름 앞에 `FREE_RIDER_VAR_`를 붙인 환경 변수로 넣습니다. `FREE_RIDER_VAR_password`의 값은 <code v-pre>{{password}}</code>에 들어갑니다. 대소문자를 구분합니다.

같은 이름이 여러 곳에 있으면 `--env-var`, `FREE_RIDER_VAR_`, `--vars-file` 순서로 먼저 씁니다.

- `FREE_RIDER_VAR_`와 `--vars-file`로 넣은 값은 출력과 보고서에서 <code v-pre>{{이름}}</code>으로 가립니다. 두 글자 이하인 값은 가리지 못합니다.
- 실행 중에 받은 토큰, 쿠키, 비밀번호 같은 이름의 값도 가립니다. 기준은 [MCP의 비밀값 가리기](./mcp.md#secrets)와 같습니다.
- `--env-var`에 적은 값은 CI 로그의 명령 줄에 그대로 남습니다. 주소처럼 공개해도 되는 값에만 쓰세요.
- 응답 본문은 실패한 단계의 것만 4,000자까지 보고서에 넣습니다. 이름과 모양으로 알아볼 수 없는 비밀값은 남을 수 있으니, 보고서를 공개하기 전에 확인하세요.

## GitHub Actions

저장소의 **Settings → Secrets and variables → Actions**에 비밀값을 넣고 이렇게 적습니다.

```yaml
name: API tests
on: [pull_request]

permissions:
  contents: read

jobs:
  ride:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v6
        with:
          node-version: 24

      - name: Run the Course
        env:
          FREE_RIDER_VAR_password: ${{ secrets.API_PASSWORD }}
          FREE_RIDER_VAR_clientSecret: ${{ secrets.API_CLIENT_SECRET }}
        run: >
          npx --yes https://github.com/dohyeon-kr/free-rider/releases/download/vX.Y.Z/free-rider-cli.tgz
          run open-api.collection.json
          --ride "Order flow"
          --env CI
          --env-var baseUrl=https://staging.example.com
          --reporter-json results/ride.json
          --reporter-junit results/ride.xml

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: ride-results
          path: results/
```

단계가 하나라도 실패하면 작업이 실패로 끝나고, 보고서는 그때도 올라갑니다. 다른 저장소에서 fork한 Pull Request에는 GitHub가 비밀값을 주지 않습니다.

직접 해 볼 수 있는 [예시 컬렉션과 시험 서버](https://github.com/dohyeon-kr/free-rider/tree/main/docs/examples/ci)가 저장소에 있습니다. Free Rider도 Pull Request마다 이 예시를 실행합니다.

## OAuth 2.0

[OAuth 2.0](./requests.md#oauth)에서 Client Credentials를 쓰는 요청은 토큰을 자동으로 받습니다. 토큰은 실행이 끝나면 사라집니다.

Authorization Code는 브라우저에서 로그인해야 해서 실행할 수 없습니다. 이런 요청은 까닭을 보여 주고 실패합니다. CI용 폴더나 요청에는 Client Credentials를 쓰거나, 받아 둔 토큰을 Bearer에 변수로 넣으세요.

## 앱과 다른 점

- **동시 요청**: [동시 요청](./concurrent-requests.md)은 앱에서만 보냅니다. <code v-pre>{{$index}}</code>는 앱의 Ride처럼 모든 단계에서 1입니다.
- **쿠키와 변수**: 빈 상태로 시작하고, 실행이 끝나면 지웁니다. 앱에서 로그인해 둔 쿠키는 쓰지 않습니다.
- **첨부 파일**: 앱에서 고른 파일의 위치는 컬렉션 파일에 없으므로 `--file`로 적습니다.
- **Mock Proxy를 거치는 코스**: 명령이 로컬 Mock Server를 직접 켜고 끝나면 닫습니다. Upstream은 <code v-pre>{{baseUrl}}</code>을 씁니다. 앱에서 바꾼 Upstream은 컬렉션 파일에 없습니다.
- **꺼 둔 환경 변수**: 껐다는 표시는 컬렉션 파일에 없습니다. 앱은 꺼 둔 변수를 쓰는 요청을 보내지 않지만, 명령은 빈 값으로 보냅니다. 값이 빈 변수가 있으면 실행할 때 이름을 알려 줍니다.
- **자동으로 넣는 헤더**: `User-Agent`는 `FreeRider/버전`, `Accept`는 `*/*`, `Accept-Language`는 `*`입니다. 앱은 `Accept`를 넣지 않고 `Accept-Language`에 시스템 언어를 넣습니다. 이 값에 따라 응답이 달라지는 서버라면 요청에 직접 적으세요.
- **직접 적은 헤더**: `Host`를 적은 요청은 앱에서도 명령에서도 실패합니다. `Origin`, 다른 사이트의 `Referer`, `TE`, `Proxy-Authorization`, GET의 `Content-Length`는 앱에서 실패하지만 명령에서는 그대로 보냅니다. `Expect: 100-continue`는 앱에서만 보낼 수 있습니다.
- **프록시와 인증서**: 시스템 설정 대신 Node.js 설정을 따릅니다. 프록시는 `NODE_USE_ENV_PROXY=1`과 `HTTPS_PROXY`로(Node.js 22.21이나 24 이상), 사내 인증서는 `NODE_EXTRA_CA_CERTS`로 지정합니다.
