export const ROUTING_FILE_KINDS = ['drawing', 'setup-sheet', 'fixture-photo'] as const
export type RoutingFileKind = (typeof ROUTING_FILE_KINDS)[number]
