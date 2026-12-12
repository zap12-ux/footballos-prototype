# agent-governor

Global CPU governor for the local agents. Samples host CPU and keeps at most `--max-active` agents running (default 1), pausing the rest with SIGSTOP and resuming with SIGCONT, so CPU is concentrated instead of split.

- `agent-governor run [--max-active N] [--interval-ms MS] id:pid[:priority] ...` — at CPU >= 85% it sheds to one agent; at <= 50% it adds one back, up to `--max-active`. Agents keep a slot for 3 ticks before a higher-priority one can swap in. Ctrl-C resumes every agent.
- `agent-governor ollama-env` — prints the Ollama limits to export before `ollama serve`: `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_MAX_QUEUE=16`, `OLLAMA_KEEP_ALIVE=10m`, plus a per-request `num_thread` suggestion (cores - 1).

Not yet wired into `packages/ai` requests or the agent console; POSIX only.
