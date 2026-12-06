def expand_template(template, env):
    """Expand ${NAME} and ${NAME:-default} placeholders in `template` from the dict `env`.

    The template is read left to right:
    - '$$' renders as a single literal '$' (so '$${X}' renders as the literal '${X}').
    - '${NAME}' renders as env[NAME]. NAME must match [A-Za-z_][A-Za-z0-9_]*;
      any other name raises ValueError. A NAME missing from env raises ValueError.
    - '${NAME:-default}' renders as env[NAME] when NAME is set to a NON-EMPTY
      value, and as `default` otherwise (unset OR empty, as in POSIX shells).
      `default` may be empty and never contains '}'.
    - A '$' followed by anything else (or by nothing) is a literal '$'.
    - A '${' with no closing '}' raises ValueError.
    - Substituted values are inserted as-is: they are never expanded again.
    """
    raise NotImplementedError
