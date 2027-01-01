/** Longest last part of a Maker's page address. */
export const PAGE_ADDRESS_MAX = 40;

/** "Ayşe's 3D Işık" -> "ayses-3d-isik": what can stand in a page's address, or '' when nothing can. */
export function toPageAddress(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, PAGE_ADDRESS_MAX)
    .replace(/^-+|-+$/g, '');
}
