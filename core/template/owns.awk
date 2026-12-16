# The Owns: globs of a task header, checked and compared as the contract says (core/contract/contract.md,
# "Owns: globs" and "Overlap"). The single source: tools/script-strings.sh embeds this file in status.sh
# as the variable OWNS_AWK, between the lines "# >>> owns" and "# <<< owns", and its awk program starts
# with "$MSG_AWK$HEADER_AWK$OWNS_AWK". Only functions: the program that embeds them calls them. No
# single quotes in this file, since it goes inside a single-quoted sh string. No regular expression:
# the parsers of the contract scan characters, so no pattern with adjacent quantifiers exists.
#
# Dialect: paths relative to the repository root, segments split on "/"; "*" any run of characters
# inside one segment (may be empty, matches a leading dot); "?" exactly one character inside one
# segment; "**" a whole segment only, zero or more segments; every other character is a literal,
# compared without letter case. The header reader has already removed spaces and tabs.
#
# Rule: two globs overlap when some path matches both. Decided exactly for this dialect by two
# reachability tables, one over the segments and one over the characters of a pair of segments. Every
# move advances at least one side, so each table fills in one forward pass.

# owns_glob_check(g): "" when the glob is valid, else the reason word of the contract: absolute,
# empty-segment, dot-segment, unsupported-character or double-star (checked in this order).
function owns_glob_check(g,   n, s, i, k, c) {
  if (substr(g, 1, 1) == "/") return "absolute"
  n = split(g, s, "/")
  for (i = 1; i <= n; i++) {
    if (s[i] == "") return "empty-segment"
    if (s[i] == "." || s[i] == "..") return "dot-segment"
    if (s[i] == "**") continue
    for (k = 1; k <= length(s[i]); k++) {
      c = substr(s[i], k, 1)
      if (c == "[" || c == "]" || c == "{" || c == "}" || c == "\\") return "unsupported-character"
      if (c == "*" && substr(s[i], k + 1, 1) == "*") return "double-star"
    }
  }
  return ""
}

# owns_valid(list): the comma-separated Owns: value when it has at least one item and every item is a
# valid glob; "" for no item at all or for an invalid one (the task then has no Owns:).
function owns_valid(list,   n, g, i, items) {
  n = split(list, g, ",")
  items = 0
  for (i = 1; i <= n; i++) {
    if (g[i] == "") continue
    if (owns_glob_check(g[i]) != "") return ""
    items++
  }
  return items > 0 ? list : ""
}

# owns_seg_meet(a, b): 1 when some single segment matches both segment patterns (neither is "**").
# State (i, j) = characters of a and b consumed.
function owns_seg_meet(a, b,   la, lb, i, j, ca, cb, R) {
  la = length(a); lb = length(b)
  R[0, 0] = 1
  for (i = 0; i <= la; i++) {
    for (j = 0; j <= lb; j++) {
      if (!((i, j) in R)) continue
      ca = (i < la) ? substr(a, i + 1, 1) : ""
      cb = (j < lb) ? substr(b, j + 1, 1) : ""
      # a star matches the empty string
      if (ca == "*") R[i + 1, j] = 1
      if (cb == "*") R[i, j + 1] = 1
      # both sides read one character
      if (ca == "" || cb == "") continue
      if (ca == "*" && cb == "*") continue
      # case folded: on a disk that ignores case "README.md" and "readme.md" are one file
      if (ca != "*" && ca != "?" && cb != "*" && cb != "?" && tolower(ca) != tolower(cb)) continue
      R[(ca == "*") ? i : i + 1, (cb == "*") ? j : j + 1] = 1
    }
  }
  return ((la, lb) in R) ? 1 : 0
}

# owns_glob_overlap(g, h): 1 when some path matches both globs. Both must be valid.
# State (i, j) = segments of g and h consumed.
function owns_glob_overlap(g, h,   A, B, la, lb, i, j, sa, sb, S) {
  la = split(g, A, "/"); lb = split(h, B, "/")
  S[0, 0] = 1
  for (i = 0; i <= la; i++) {
    for (j = 0; j <= lb; j++) {
      if (!((i, j) in S)) continue
      sa = (i < la) ? A[i + 1] : ""
      sb = (j < lb) ? B[j + 1] : ""
      # "**" matches zero segments
      if (sa == "**") S[i + 1, j] = 1
      if (sb == "**") S[i, j + 1] = 1
      if (sa == "" || sb == "") continue
      if (sa == "**" && sb == "**") continue
      # "**" eats a segment of the other side and stays
      if (sa == "**") { S[i, j + 1] = 1; continue }
      if (sb == "**") { S[i + 1, j] = 1; continue }
      if (owns_seg_meet(sa, sb)) S[i + 1, j + 1] = 1
    }
  }
  return ((la, lb) in S) ? 1 : 0
}

# owns_overlap(l1, l2): the first overlapping pair "g1 ~ g2" of two valid comma-separated Owns:
# lists (the globs of the first list in order and, for each, those of the second), "" when none.
function owns_overlap(l1, l2,   P, Q, np, nq, x, y) {
  np = split(l1, P, ","); nq = split(l2, Q, ",")
  for (x = 1; x <= np; x++)
    for (y = 1; y <= nq; y++)
      if (P[x] != "" && Q[y] != "" && owns_glob_overlap(P[x], Q[y])) return P[x] " ~ " Q[y]
  return ""
}
