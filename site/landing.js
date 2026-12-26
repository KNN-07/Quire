// Plays each section's entrance (landing.css) the first time it scrolls into view. Only sections below
// the fold are ever hidden, so nothing flickers on load and the page is complete without this script.
const parts = ".l-head, .l-shot, .l-views, .l-list, .l-command, .l-proof, .l-facts, .l-index, .l-table, .l-questions, .l-close";

export function playOnScroll(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      entry.target.classList.replace("l-wait", "l-play");
    }
  }, { rootMargin: "0px 0px -10% 0px" });
  const waiting = [...root.querySelectorAll(parts)].filter((part) => part.getBoundingClientRect().top > innerHeight);
  for (const part of waiting) {
    part.classList.add("l-wait");
    observer.observe(part);
  }
  return () => {
    observer.disconnect();
    for (const part of waiting) part.classList.remove("l-wait", "l-play");
  };
}
