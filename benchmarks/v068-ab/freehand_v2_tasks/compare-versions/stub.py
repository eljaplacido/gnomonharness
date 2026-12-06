def compare_versions(a, b):
    """Compare two Semantic Versioning 2.0.0 strings by precedence.

    Return -1 if a < b, 0 if they have equal precedence, 1 if a > b.

    - A version is MAJOR.MINOR.PATCH, each a non-negative integer written
      without leading zeros ('01' is invalid, '0' is fine), optionally followed
      by '-' and a pre-release, then optionally '+' and build metadata.
    - A pre-release is one or more dot-separated identifiers of [0-9A-Za-z-];
      no identifier may be empty, and a purely numeric identifier may not have
      leading zeros. Build metadata identifiers are [0-9A-Za-z-], non-empty.
    - Precedence follows semver.org section 11: compare MAJOR, MINOR, PATCH
      numerically; a version WITH a pre-release is lower than the same version
      without one; pre-releases compare identifier by identifier, numeric
      identifiers numerically, alphanumeric ones in ASCII order, numeric lower
      than alphanumeric, and a shorter list lower when all its identifiers are
      equal. Build metadata is ignored.
      Example: 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta
               < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0
    - Raise TypeError if either argument is not a str; ValueError if either is
      not a valid version.
    """
    raise NotImplementedError
