/**
 * The most bytes of the one line of JSON that makersmcp writes on a kit's stdin for a kit whose input is params
 * (BuiltCommand.stdin), which the supervisor reads before it starts the kit: buildCommand refuses a call whose line is
 * longer, and the supervisor stops on one, starting no kit. Each value is held to MOST_VALUE_BYTES first, and a kit reads
 * no more of its stdin than this either (voiceoverfit 0.2.0 reads 64 MiB of it).
 */
export const MOST_PARAMS_LINE_BYTES = 64 * 1024 * 1024;
