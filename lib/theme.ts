export const THEME_STORAGE_KEY = "todo-theme";

export type Theme = "light" | "dark";

/**
 * Runs before hydration so <html data-theme> is set before first paint.
 * A saved preference wins; otherwise fall back to the OS color scheme.
 */
export const THEME_INIT_SCRIPT = `(function(){var t=null;try{t=window.localStorage.getItem("${THEME_STORAGE_KEY}");}catch(e){}if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.dataset.theme=t;})();`;
