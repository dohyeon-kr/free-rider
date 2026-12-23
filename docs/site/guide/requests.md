# 요청과 저장

## 컬렉션, 폴더, 요청

사이드바의 `+`로 컬렉션을 만들고 요청을 추가합니다. 컬렉션과 폴더는 접고 펼칠 수 있으며 컬렉션 제목 옆 선택 메뉴에서 현재 컬렉션을 바꿉니다.

요청 편집기는 다음 탭을 제공합니다.

| 탭 | 용도 |
| --- | --- |
| Params | URL query parameter |
| Headers | 요청 헤더 |
| Body | 문자열, form-urlencoded 또는 multipart 본문 |
| Auth | Bearer / Basic 인증 |
| Vars | 요청 범위 변수 |
| Docs | 요청 설명 |

## URL과 HTTP 메서드

요청 URL은 `http://` 또는 `https://` 절대 주소여야 합니다. <code v-pre>{{BASE_URL}}</code> 같은 변수를 먼저 치환한 뒤 URL을 검증합니다.

지원 범위는 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, `QUERY`와 유효한 사용자 정의 HTTP 메서드입니다.

- `CONNECT`는 지원하지 않습니다.
- `TRACE`, `TRACK`은 지원하지 않습니다.
- URL에 `user:password@host` 형식의 인증정보를 넣을 수 없습니다. Auth 또는 `Authorization` 헤더를 사용하세요.
- `GET`과 `HEAD`에서는 Body를 전송하지 않습니다.

## Params와 Headers

활성화된 항목만 전송합니다. Params 값이 빈 문자열이면 해당 query parameter를 추가하지 않습니다.

키와 값에 변수를 사용할 수 있는 위치는 기능마다 다릅니다. 현재 요청 실행 시 URL, query 값, header 값, body와 Auth 값의 <code v-pre>{{NAME}}</code>를 해석합니다.

## Body와 파일 첨부

일반 Body는 변수 치환 후 문자열로 전송합니다. multipart Body에서는 text part와 file part를 함께 보낼 수 있습니다.

- multipart text 값에도 변수를 사용할 수 있습니다.
- multipart 파일의 총 크기는 요청당 **50MB 이하**입니다.
- multipart 전송 시 `Content-Type`은 런타임이 boundary를 붙일 수 있도록 Free Rider가 직접 제거하고 `FormData`에 맡깁니다.
- 파일 슬롯을 더 이상 해석할 수 없는 경우 파일을 다시 선택해야 합니다.

### Form URL Encoded

Body 형식에서 **Form URL Encoded**를 고르면 key-value 표로 입력합니다. 값은 원래 값 그대로 적으면 되고, 보낼 때 변수를 치환한 뒤 `application/x-www-form-urlencoded` 규칙으로 인코딩합니다. 그래서 `+`, `/`, `=`가 든 Base64 값이나 `&`, 공백, 한글도 서버에서 원래 값으로 읽힙니다.

- `Content-Type` 헤더를 직접 넣지 않았다면 `application/x-www-form-urlencoded`를 자동으로 붙입니다. 직접 넣었다면(예: `charset` 지정) 그 값을 그대로 씁니다.
- 체크를 끈 행은 보내지 않습니다. GET/HEAD 요청에는 본문과 자동 헤더를 붙이지 않습니다.
- form 행은 요청의 `form` 필드에 저장되며, 기존 `body` 문자열은 건드리지 않습니다.

## Auth

컬렉션, 폴더, 요청 범위에서 Auth를 상속할 수 있습니다. 요청에서 명시한 Auth가 상위 범위보다 우선합니다.

### Bearer

```text
Bearer {{accessToken}}
```

### Basic

사용자명과 비밀번호를 합쳐 Base64 Basic Authorization 헤더를 생성합니다. Auth 값에도 변수를 사용할 수 있습니다.

## 저장과 탭

저장 버튼 또는 <kbd>Cmd</kbd> + <kbd>S</kbd>로 암호화된 로컬 워크스페이스에 저장합니다.

탭을 닫을 때 변경 내용이 있으면 저장 / 버리기 / 취소를 선택할 수 있습니다. 탭 우클릭 메뉴에서는 현재 탭, 다른 탭, 저장된 탭, 모든 탭을 닫을 수 있습니다.

컬렉션 메뉴에서는 컬렉션 전체를 삭제할 수 있습니다. 마지막 컬렉션까지 지우면 새 컬렉션을 만들거나 파일을 가져오는 화면이 나옵니다.

### 폴더 삭제

폴더 메뉴에서 **폴더 삭제**를 누르면 폴더만 지웁니다. 안에 있던 요청과 하위 폴더는 지우지 않고 한 단계 위로 옮깁니다. 폴더에 설정한 변수, 헤더, 인증은 함께 사라지므로 옮긴 요청이 그 설정을 쓰고 있었는지 확인하세요. 옮길 위치에 같은 이름의 폴더가 있으면 삭제하지 않고 이름을 먼저 바꾸도록 안내합니다.

### 컬렉션 내보내기

컬렉션 메뉴의 **컬렉션 내보내기**로 컬렉션을 파일로 저장해 공유할 수 있습니다. 환경변수는 이름만 넣고 값은 뺍니다. 요청의 Auth, Headers, Params, Vars, Form에 직접 입력한 비밀값도 비웁니다. 비우는 항목은 내보내기 전 확인 창에 나옵니다. 앱에 저장된 값은 바뀌지 않습니다. 값까지 넣으려면 **비밀값도 그대로 넣기**를 선택하세요.

URL, Body, Interceptor 코드, Mock 응답 본문에 직접 적은 값은 그대로 들어갑니다. 내보내기 전에 <code v-pre>{{TOKEN}}</code> 같은 변수로 바꾸세요. Git 저장소에 저장할 때도 [같은 규칙](./git.md#shared-values)을 적용합니다.

## 응답과 콘솔

응답 영역의 Body 탭에는 서버 응답을 표시합니다. 응답을 받지 못하면 같은 자리에 **응답을 받지 못했습니다**와 실패한 이유를 표시하고, **콘솔 보기**로 자세한 기록을 열 수 있습니다. 응답은 받았지만 Interceptor에서 오류가 났다면 응답 위에 오류를 표시합니다. 직접 취소한 요청은 실패가 아니라 **취소됨**으로 표시합니다.

스크립트 로그는 콘솔 탭에 표시합니다. 응답은 최대 **10MB**까지 읽습니다.

요청 자체의 네트워크 타임아웃은 **30초**이며 HTTP redirect는 자동으로 따라가지 않고 오류로 처리합니다.
