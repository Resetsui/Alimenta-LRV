// Saudação institucional discreta por turno do dia (pt-BR).

export function greetingForHour(hour: number): "Bom dia" | "Boa tarde" | "Boa noite" {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 12) return "Bom dia";
  if (h >= 12 && h < 18) return "Boa tarde";
  return "Boa noite";
}

export function firstNameOf(fullName?: string | null): string {
  if (!fullName) return "";
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return first;
}

export function formatGreeting(fullName?: string | null, hour: number = new Date().getHours()): string {
  const base = greetingForHour(hour);
  const first = firstNameOf(fullName);
  return first ? `${base}, ${first}` : base;
}
