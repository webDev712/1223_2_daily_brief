export const guides = {
  "get-started": ["Get Started & User Roles", "Primeros pasos y roles", "3:02"],
  "teams-roles": ["Teams & Roles", "Equipos y roles", "0:42"],
  "bot-connect": ["Bot Connect", "Bot Connect", "1:31"],
  "daily-brief": ["Daily Brief", "Resumen diario", "3:27"],
  findings: ["Findings", "Hallazgos", "0:58"],
  tasks: ["Brief Tasks", "Tareas", "0:34"],
  handoff: ["Handoff", "Entrega de turno", "1:08"],
  "time-off": ["Time Off Cover", "Cobertura de ausencias", "1:10"],
  reports: ["Reports: Create, Edit, Delete", "Reportes: crear, editar y eliminar", "3:02"],
  "brief-history": ["Brief History", "Historial de resúmenes", "0:31"],
  settings: ["Settings", "Configuración", "0:30"],
  departments: ["Departments", "Departamentos", "0:43"],
} as const;

export type Guide = keyof typeof guides;

export function sectionGuides(section: string): Guide[] {
  switch (section) {
    case "daily-brief":
      return ["daily-brief", "findings", "tasks", "handoff", "time-off"];
    case "brief-history":
      return ["brief-history"];
    case "reports":
      return ["reports", "get-started"];
    case "teams-and-roles":
      return ["teams-roles", "bot-connect", "get-started"];
    case "settings":
      return ["settings", "departments"];
    default:
      return [];
  }
}
