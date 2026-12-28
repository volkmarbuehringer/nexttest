export const VIEWPORT_COOKIE_NAME = "todo_viewport";

export const VIEWPORT_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * Tiny synchronous bootstrap for the clients page: remembers whether the
 * current viewport is below Tailwind's md breakpoint so the next server render
 * can use the compact mobile page size (5 rows instead of 15).
 */
export const VIEWPORT_BOOTSTRAP_SCRIPT = `(function(){try{var m=window.matchMedia("(max-width: 767px)").matches?"mobile":"desktop";var re=new RegExp("(?:^|; )${VIEWPORT_COOKIE_NAME}=([^;]*)").exec(document.cookie);if(!re||decodeURIComponent(re[1])!==m){document.cookie="${VIEWPORT_COOKIE_NAME}="+m+"; path=/; max-age=${VIEWPORT_COOKIE_MAX_AGE_SECONDS}; samesite=lax";}}catch(e){}})();`;
