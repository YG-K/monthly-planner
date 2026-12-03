# 월간 일정

TickTick의 월 보기를 본뜬 개인용 월간 일정·할 일 웹앱입니다.

- 주소: https://yg-k.github.io/monthly-planner/
- 일정은 Firebase(Firestore)에 저장되고, 로그인한 본인만 읽고 쓸 수 있습니다(`firestore.rules`).
- 한국 공휴일은 GitHub Actions가 매일 공공데이터포털(한국천문연구원 특일 정보)에서 받아 `holidays.js`로 저장합니다. 키는 저장소 Secrets의 `HOLIDAY_API_KEY`에 있습니다.
