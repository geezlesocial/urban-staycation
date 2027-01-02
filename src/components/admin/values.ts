export function text(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}
export function number(data: FormData, name: string) {
  return Number(text(data, name));
}
export function minor(data: FormData, name: string) {
  return Math.round(number(data, name) * 100);
}
