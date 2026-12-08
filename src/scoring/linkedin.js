/** @param {string} input @returns {string | null} */
export function linkedInProfile(input) {
  if (!/^(?:https?:\/\/)?(?:[a-z]+\.)?linkedin\.com\/in\//i.test(input)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
    const slug = decodeURIComponent(url.pathname.match(/^\/in\/([^/]+)\/?$/i)?.[1] ?? '');
    if (!/^[\p{L}\p{N}._-]{1,100}$/u.test(slug)) return null;
    return 'https://www.linkedin.com/in/' + encodeURIComponent(slug);
  } catch { return null; }
}
