# 계정 없는 API 클라이언트

Free Rider는 회원 가입이나 로그인 없이 쓰는 맥용 API 클라이언트예요. 앱을 열면 바로 요청을 만들어요. 여기서는 계정이 없으면 데이터가 어디에 남는지, 앱이 언제 인터넷에 접속하는지, 무엇이 안 되는지를 정리했어요. 앱의 코드와 실제로 저장된 파일을 보고 적었어요.

<img src="./images/no-account-ko.webp" width="1200" height="760" alt="로그인하지 않은 Free Rider에서 요청을 보내고 200 OK 응답을 받은 화면" />

## 계정 없이 되는 일

모든 기능을 그대로 써요. HTTP, SSE, WebSocket 요청과 환경변수, OpenAPI 동기화, Ride, Mock Server, Git 연동까지 로그인을 묻지 않아요. 유료 기능도 없어요.

테스트하는 API에 로그인이 필요하다면 그 로그인은 따로 해야 해요. 방법은 [요청과 저장](./requests.md)에 있어요.

## 데이터가 남는 곳

데이터는 이 맥의 `~/Library/Application Support/open-api-client` 폴더에 저장돼요. Free Rider 서버는 없어요.

| 내용 | 파일 | 암호화 |
| --- | --- | --- |
| 컬렉션, 환경 값 | `workspace.enc` | 해요 |
| 최근 요청 기록 200개 | `network-history.enc` | 해요 |
| OAuth 토큰 | `oauth-tokens.enc` | 해요 |
| API가 보낸 쿠키 | `Partitions/free-rider-api/Cookies` | 쿠키 값만 해요 |
| 응답 캐시 | `Partitions/free-rider-api/Cache` | 하지 않아요 |

맥의 키체인에 보관한 키로 암호화해요. 파일만 다른 컴퓨터로 옮기면 암호화한 내용을 읽을 수 없어요.

쿠키는 값을 암호화하고, 쿠키 이름과 도메인, 만료 시각은 그대로 저장해요. 예전 버전에서 암호화하지 않고 저장한 쿠키는 업데이트한 앱을 처음 켤 때 암호화해요. 그 뒤에 예전 버전으로 돌아가면 저장된 쿠키가 지워져요. 다시 업데이트해도 돌아오지 않아서 API에 새로 로그인해야 해요.

응답 캐시는 암호화하지 않아요. 캐시에는 요청 주소와 응답 내용이 남을 수 있어요. 서버가 응답에 `Cache-Control: no-store`를 넣으면 [캐시에 저장하지 않아요](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control#no-store). 맥을 여럿이 쓰거나 잃어버릴 때가 걱정된다면 디스크 전체를 암호화하는 [FileVault](https://support.apple.com/guide/mac-help/mh11785/mac)를 켜 두세요.

## 앱이 인터넷에 접속할 때

내가 보낸 요청 말고도 앱이 접속하는 곳이 있어요.

- **업데이트 확인**: 앱을 켠 뒤와 6시간마다 `update.electronjs.org`에 새 버전이 있는지 물어봐요. 앱 버전과 맥의 종류(Apple Silicon, Intel)를 보내요.
- **공지**: 앱을 켤 때와 공지를 열 때 `github.com`에서 공지 목록을 받아요.
- **스크립트 문서**: 앱에서 스크립트 API 문서를 열면 `raw.githubusercontent.com`에서 받아요.

컬렉션이나 요청 내용은 이곳으로 보내지 않아요. 사용 기록이나 오류를 모아 보내는 코드도 없어요.

[AI 도구를 연결하는 MCP](./mcp.md)는 처음부터 켜져 있어요. 이 컴퓨터에서만 열리지만, 연결한 AI 도구는 컬렉션을 읽고 그 내용을 AI 회사의 서버로 보낼 수 있어요. 쓰지 않는다면 화면 오른쪽 아래 **MCP 켜짐**을 눌러 끄세요.

## 계정이 없어서 안 되는 일

- 다른 컴퓨터와 자동으로 맞춰지지 않아요.
- 컬렉션을 웹에서 보거나 팀원을 초대할 수 없어요.
- 맥을 잃어버리면 앱 데이터를 되찾을 방법이 없어요.

팀과 나눠 쓰거나 백업하려면 [컬렉션을 Git에 저장](./git.md)하세요. 이때 환경 값은 빼고, 이름으로 찾은 비밀값은 비워요. 주소나 Body에 직접 적은 비밀값은 찾지 못해서 그대로 들어가요. [공유 파일에 포함하지 않는 값](./git.md#shared-values)을 먼저 읽어 보세요.

## 다른 앱은 계정 없이 어디까지 되나요

2026년 12월에 각 제품의 공식 문서에서 확인한 내용이에요.

| 앱 | 계정 없이 |
| --- | --- |
| Bruno | [계정이 필요 없어요](https://docs.usebruno.com/introduction/getting-started). 유료 라이선스를 살 때만 이메일을 써요. |
| Insomnia | 로그인하기 전에도 [Scratch Pad](https://developer.konghq.com/insomnia/storage/)를 써요. 데이터는 이 컴퓨터에 저장돼요. |
| Postman | 로그인하지 않으면 [가벼운 API 클라이언트](https://learning.postman.com/docs/getting-started/basics/using-api-client/)로 요청을 보내요. 컬렉션과 환경은 로그인해서 워크스페이스로 옮겨야 써요. |

여러 컴퓨터에서 같은 데이터를 써야 하거나 팀원과 함께 바로 고쳐야 한다면 계정이 있는 앱이 더 편할 수 있어요.

## 직접 확인하기

저장된 파일은 터미널에서 이렇게 봐요.

```sh
ls -la ~/Library/Application\ Support/open-api-client
```

`.enc` 파일은 열어도 내용이 보이지 않아요. 앱이 접속하는 주소는 [공개된 소스 코드](https://github.com/dohyeon-kr/free-rider)에 있어요.

## 함께 보면 좋은 문서

- [시작하기: 설치하고 첫 요청 보내기](./getting-started.md)
- [Git 연동](./git.md)
- [오픈소스와 라이선스](../license.md)
