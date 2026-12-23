# Free Rider 로고

앱 아이콘, 문서 사이트, 공유 이미지가 모두 이 폴더의 파일을 씁니다.

| 파일 | 쓰는 곳 |
| --- | --- |
| `symbol.svg`, `symbol-ink.svg`, `symbol-white.svg` | 심볼. 라임, 검정, 흰색 |
| `symbol-16.svg`, `symbol-32.svg` | 16px, 32px에 맞춘 심볼 |
| `lockup-dark.svg`, `lockup-light.svg`, `lockup-white.svg` | 심볼과 이름. 어두운 배경, 밝은 배경, 흰색 한 가지 |
| `app-icon.svg`, `app-icon-16.svg`, `app-icon-32.svg` | 앱 아이콘 원본 |
| `app-icon-*.png` | 앱 아이콘(32px 이상)과 파비콘(16, 32, 256px) |

## 규칙

한 칸은 심볼 높이의 14분의 1입니다.

- **모양:** 획은 3칸, 틈은 2칸, 기울기는 14칸에 3칸입니다. 눈에 고르게 보이도록 가로획과 다리는 조금 가늘게 그렸으니, 다시 그리지 말고 파일을 그대로 씁니다.
- **가로형:** 글자 높이는 9칸, 심볼과 글자 사이는 3칸입니다.
- **여백:** 둘레를 6칸 이상 비웁니다.
- **최소 크기:** 심볼은 16px, 가로형은 높이 20px입니다. 16px과 32px에는 전용 파일을 씁니다.
- **색:** 라임 `#d4ff00`, 검정 `#131415`, 흰색 `#f4f4f2`. 라임은 어두운 배경에만 씁니다.
- 늘이거나 기울이거나 뒤집지 않습니다.

## 고치기

SVG를 고친 뒤 문서 사이트의 개발 의존성을 설치하고 다음을 실행합니다.

```sh
node docs/site/demo/build-icons.mjs   # app-icon-*.png
npm run --prefix docs/site build
node docs/site/demo/build-og.mjs      # 공유 이미지
```

## 글꼴

이름은 Tomorrow Bold를 심볼과 같은 각도로 기울인 윤곽선입니다. 글꼴 저작권과 라이선스는 [tomorrow-OFL.txt](./tomorrow-OFL.txt)에 있습니다.
