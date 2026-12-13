export const GUEST_SESSION_TTL_DAYS = 7;
export const GUEST_SESSION_TTL_MS = GUEST_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

// 만료 직전에 시작된 요청과 겹치지 않도록 만료 후 하루가 지나면 정리합니다.
export const EXPIRED_SESSION_GRACE_DAYS = 1;

// 같은 IP에서 일정 시간 동안 새로 발급할 수 있는 게스트 수입니다.
export const GUEST_CREATION_LIMIT = 30;
export const GUEST_CREATION_WINDOW_SECONDS = 10 * 60;
