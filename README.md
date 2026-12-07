# Repo Desk – 내 GitHub 레포 관리 (Edge 확장)

팝업에서 내 GitHub 레포를 한눈에 보고 관리하는 확장이에요.

## 기능
- 레포 목록을 최근 push 순으로 보여줘요 (본인 레포, 협업 레포, 조직 레포 포함)
- 검색(이름·설명·언어·토픽)과 필터(전체 / ★고정 / 공개 / 비공개 / Pages / 보관됨)
- ★ 고정: 고정한 레포는 항상 맨 위에 나와요. 고정 목록은 브라우저 동기화로 저장돼요
- 레포를 클릭하면 GitHub에서 열려요 (Ctrl 클릭이나 휠 클릭은 백그라운드 탭)
- 키보드: ↑↓로 고르고 Enter로 열기, Shift+Enter로 상세 보기
- 상세 탭
  - 커밋: 최근 커밋 10개
  - 이슈: 열린 이슈 목록, 새 이슈 버튼
  - PR: 열린 PR 목록 (브랜치 표시), 새 PR 버튼
  - Pages: 배포 상태(완료/진행 중/실패), 주소, 소스, 마지막 배포 시각
  - 관리: 설명·웹사이트·토픽 수정, 보관/보관 해제 (한 번 더 눌러야 실행돼요)
- **Actions**
  - 레포 목록의 이름 옆 점: 마지막 실행 상태 (초록 성공 · 빨강 실패 · 노랑 깜빡임 실행 중)
  - ▶ 버튼 → 모아보기: 고정 레포와 최근 push한 레포의 실행을 한 화면에서 (필터: 전체 / 진행 중 / 실패)
  - 상세 → Actions 탭: 최근 실행 15개, 수동 실행(workflow_dispatch)
  - 실행마다: 펼치면 job별 결과와 실패한 step, 재실행(실패했으면 실패한 job만), 실행 중이면 취소
  - 진행 중인 실행이 있으면 팝업이 8초마다 자동 갱신
  - 실행이 끝나면 데스크톱 알림 (성공/실패, 누르면 해당 실행 페이지가 열려요). 고정 레포와 최근 3일 안에 push한 레포를 2분마다 확인해요
- **그룹**: 상세 화면에서 `+ 그룹 추가`로 "과제", "확장"처럼 직접 분류해요. 목록에 `#그룹` 필터 칩이 생기고, 검색에도 걸려요
- **단축키**: `Alt+G`로 팝업 열기 (edge://extensions/shortcuts 에서 바꿀 수 있어요)
- **주소창 검색**: 주소창에 `gh` + Space 후 레포 이름 → Enter로 바로 열기
  - 뒤에 `actions` `i`(이슈) `pr` `s`(설정) `p`(Pages 설정) `c`(커밋)를 붙이면 그 페이지로 가요. 예: `gh 옷장 actions`
- **토큰 만료 경고**: 만료 7일 전부터 팝업 위에 배너가 떠요
- **Actions 실패 배지**: 감시 중인 레포의 최근 실행이 실패하면 아이콘 배지가 빨간 ✕로 바뀌어요
- **명령어 복사** (PowerShell): clone · pull · 패치 적용(다운로드 폴더의 가장 최근 .patch로 `git am` 후 push) · URL. 레포 폴더 위치는 설정에서 바꿀 수 있어요
- 마지막으로 고른 필터를 기억해요
- 새 레포 만들기 (공개/비공개, README 같이 만들기)
- 아이콘 배지: 내 레포 전체의 열린 이슈+PR 개수 (15분마다 갱신, 설정에서 끌 수 있어요)
- **🧸 핍(Pip) 연동**: 데스크톱 펫 [핍](https://github.com/Ricochet-cloud/pixel-pet-pip)이 말풍선으로 알려줘요
  - Actions 성공(핍이 점프) · 실패(핍이 걱정), 새 이슈/PR, 토큰 만료 3일 전·만료됨
  - 말풍선을 누르면 해당 실행·이슈·PR·토큰 페이지가 열려요
  - 설정 → `핍이 말풍선으로 알려주기` 켜고, 핍 설정 → 🔌 외부 연동의 **키**를 붙여넣은 뒤 `핍한테 말 걸어보기`로 확인
  - `핍이 알려주면 윈도우 알림은 생략`: 핍이 꺼져 있으면 원래대로 윈도우 알림이 떠요
  - 통신은 이 PC 안(`127.0.0.1`)에서만 하고, 키가 맞아야 핍이 대답해요

## 설치 (Edge)
1. `edge://extensions` 열기
2. 왼쪽 아래 **개발자 모드** 켜기
3. **압축을 푼 항목 로드** → 이 폴더 선택
4. 툴바의 아이콘을 누르면 설정 화면이 나와요. 토큰을 넣으면 시작돼요

## 토큰 만들기 (Fine-grained)
https://github.com/settings/personal-access-tokens/new

- Repository access: **All repositories**
- Repository permissions:
  - Administration: **Read and write** (새 레포, 설명·토픽 수정, 보관)
  - Contents: Read-only
  - Issues: Read-only
  - Pull requests: Read-only
  - Pages: Read-only
  - Actions: **Read and write** (실행 기록, 재실행, 취소, 수동 실행)
  - Deployments: Read-only
  - Metadata: Read-only (자동으로 켜져요)

보기만 할 거라면 Administration을 Read-only로 해도 돼요. 그러면 수정·보관·새 레포 만들기만 안 돼요.

토큰은 `chrome.storage.local`에만 저장되고 `api.github.com` 말고는 어디에도 보내지 않아요.
