# The forecast of a plan, worked out as the contract says (core/contract/contract.md, "Forecast"): the size
# table, the correction, the simulation and the lines. The single source: tools/script-strings.sh embeds
# this file in status.sh as the variable FORECAST_AWK, between the lines "# >>> forecast" and
# "# <<< forecast". Only functions: the program that embeds them calls them. No single quotes in this file,
# since it goes inside a single-quoted sh string.
#
# It reads the header arrays of HEADER_AWK, compares globs with OWNS_AWK, and takes from the program that
# embeds it: order[1..total] (the keys of the files, in plan order), state[] already empty for a
# duplicated id, unblocks[] by id, wide, and the functions to_epoch, tier_of and is_owner.
#
# fc_run(path) works everything out, path being the _sizes.tsv of the project or "" without one. It returns 1
# when there is a forecast, and leaves:
#   fc_lines, fc_min[N], fc_max[N]   the lines, one per number of workers from 1 to fc_lines
#   fc_tokens_min, fc_tokens_max     the tokens
#   fc_nowner, fc_owner[i]           the ids of the owner tasks
#   fc_nunsized, fc_unsized[i]       the ids of the unsized tasks; fc_written[i] is the Size: of each as written
#   fc_active[tier, m]               set when the correction of a tier is active; m is 1 for minutes, 2 for tokens
#   fc_table                         default, project or invalid
# Everything but the lines and the tokens is there even when it returns 0.

# The table in use: FC_T[size, 1..4] = minutes min and max, tokens min and max.
function fc_load_table(path,   n, d, i, j, l, f, own, row, bad, found) {
  n = split("small 5 10 75000 150000 medium 8 20 115000 225000 large 15 30 175000 350000", d, " ")
  for (i = 1; i <= n; i += 5) for (j = 1; j <= 4; j++) FC_T[d[i], j] = d[i + j] + 0
  fc_table = "default"
  if (path == "") return
  fc_table = "project"; bad = 0
  while ((getline l < path) > 0) {
    sub(/\r$/, "", l); sub(/^[ \t]+/, "", l); sub(/[ \t]+$/, "", l)
    if (l == "" || l ~ /^#/) continue
    n = split(l, f, /[ \t]+/)
    if (n != 5 || !((f[1], 1) in FC_T) || (f[1] in own)) { bad = 1; break }
    own[f[1]] = 1
    for (j = 1; j <= 4; j++) { if (f[j + 1] !~ /^[0-9]+$/ || f[j + 1] + 0 < 1) bad = 1; row[f[1], j] = f[j + 1] + 0 }
    if (row[f[1], 1] > row[f[1], 2] || row[f[1], 3] > row[f[1], 4]) bad = 1
    if (bad) break
  }
  close(path)
  if (bad) { fc_table = "invalid"; return }
  for (i in own) for (j = 1; j <= 4; j++) FC_T[i, j] = row[i, j]
}

function fc_sized(x) { return !is_owner(x) && ((size[x], 1) in FC_T) }

# The samples of a done task: minutes (m = 1) and tokens (m = 2) of its tier.
function fc_sample(x, limit,   t, a, b, took) {
  t = tier_of(x); a = to_epoch(started[x]); b = to_epoch(finished[x])
  if (a != "" && b != "") {
    took = (b - a) / 60
    if (took >= 2 && took <= limit) { fc_count[t, 1]++; fc_real[t, 1] += took; fc_twice[t, 1] += FC_T[size[x], 1] + FC_T[size[x], 2] }
  }
  if (tokens[x] ~ /^[0-9]+$/ && tokens[x] + 0 > 0) { fc_count[t, 2]++; fc_real[t, 2] += tokens[x]; fc_twice[t, 2] += FC_T[size[x], 3] + FC_T[size[x], 4] }
}

# Column j of the table for a task, corrected.
function fc_value(x, j,   t, m, v) {
  t = tier_of(x); m = (j <= 2) ? 1 : 2; v = FC_T[size[x], j]
  if (!((t, m) in fc_active)) return v
  v = int((4 * v * fc_real[t, m] + fc_twice[t, m]) / (2 * fc_twice[t, m]))
  return v < 1 ? 1 : v
}

# What every path of a glob starts with, a "/" closing each path (the text before the first wildcard), and
# what it ends with, a "/" opening each path (the text after the last one). Two globs overlap only when
# one start begins with the other and one end finishes with the other, which is far cheaper to compare than
# the globs themselves.
function fc_prefix(g) {
  if (match(g, /[*?]/)) g = substr(g, 1, RSTART - 1); else g = g "/"
  return tolower(g)
}
function fc_suffix(g) {
  if (match(g, /[*?][^*?]*$/)) g = substr(g, RSTART + 1); else g = "/" g
  return tolower(g)
}
function fc_apart(a, i, b, j,   p, q, l) {
  p = fc_pre[a, i]; q = fc_pre[b, j]; l = (length(p) < length(q)) ? length(p) : length(q)
  if (substr(p, 1, l) != substr(q, 1, l)) return 1
  p = fc_suf[a, i]; q = fc_suf[b, j]; l = (length(p) < length(q)) ? length(p) : length(q)
  return substr(p, length(p) - l + 1) != substr(q, length(q) - l + 1)
}

# Whether the tasks in positions a and b collide; each pair is compared once, when first needed.
function fc_clash(a, b,   k) {
  k = (a < b) ? a SUBSEP b : b SUBSEP a
  if (!(k in fc_pair)) fc_pair[k] = fc_collide(a, b)
  return fc_pair[k]
}
function fc_collide(a, b,   m, rs, j, i) {
  m = split(repos[fc_key[a]], rs, ",")
  for (j = 1; j <= m; j++) if (rs[j] != "" && index("," repos[fc_key[b]] ",", "," rs[j] ",")) return 1
  if (!fc_nglob[a] || !fc_nglob[b]) return wide
  for (i = 1; i <= fc_nglob[a]; i++)
    for (j = 1; j <= fc_nglob[b]; j++)
      if (!fc_apart(a, i, b, j) && owns_glob_overlap(fc_glob[a, i], fc_glob[b, j])) return 1
  return 0
}

function fc_end(k,   i) { for (i = 1; i <= fc_nout[k]; i++) fc_need[fc_out[k, i]]-- }

# One simulation, with n workers and the minimums (m = 1) or the maximums (m = 2): the time when the last
# task ends. fc_waited is set when some task had to wait for a worker. Tasks are positions 1..fc_n, by priority.
function fc_simulate(n, m,   now_t, nrun, run, nleft, left, i, j, k, r, ok, moved, end_at, next_t) {
  now_t = 0; nrun = 0; nleft = fc_n
  for (i = 1; i <= fc_n; i++) { left[i] = i; fc_need[i] = fc_ndep[i] }
  while (1) {
    # end what takes no time, until nothing changes
    do {
      moved = 0; j = 0
      for (i = 1; i <= nleft; i++) {
        k = left[i]
        if (!fc_dur[k, m] && fc_need[k] <= 0) { fc_end(k); moved = 1 } else left[++j] = k
      }
      nleft = j
    } while (moved)
    # start, by priority
    j = 0
    for (i = 1; i <= nleft; i++) {
      k = left[i]
      ok = (fc_dur[k, m] && fc_need[k] <= 0 && (nrun < n || !fc_waited))
      if (ok) for (r = 1; r <= nrun; r++) if (fc_clash(k, run[r])) { ok = 0; break }
      if (ok && nrun >= n) { fc_waited = 1; ok = 0 }
      if (ok) { run[++nrun] = k; end_at[k] = now_t + fc_dur[k, m] } else left[++j] = k
    }
    nleft = j
    if (nrun == 0) {
      if (nleft == 0) return now_t
      # a cycle: the first one left stops waiting
      fc_need[left[1]] = 0
      continue
    }
    # move on to the earliest end
    next_t = end_at[run[1]]
    for (r = 2; r <= nrun; r++) if (end_at[run[r]] < next_t) next_t = end_at[run[r]]
    now_t = next_t; j = 0
    for (r = 1; r <= nrun; r++) if (end_at[run[r]] == now_t) fc_end(run[r]); else run[++j] = run[r]
    nrun = j
  }
}

function fc_run(path,   i, j, k, m, x, s, limit, nopen, open, nsized, rank, r, bs, q, at, ks, g, n, a, b, listed) {
  fc_load_table(path)
  limit = 0
  for (k in FC_T) { split(k, ks, SUBSEP); if (ks[2] == 2 && FC_T[k] > limit) limit = FC_T[k] }
  limit *= 4
  nopen = 0; nsized = 0; fc_nowner = 0; fc_nunsized = 0
  for (i = 1; i <= total; i++) {
    x = order[i]; s = state[x]
    if (s == "done" && fc_sized(x)) fc_sample(x, limit)
    if (s == "done" || s == "cancelled" || s == "abandoned") continue
    open[++nopen] = x
    if (fc_sized(x)) { nsized++; continue }
    j = hdr_idof(x)
    if (is_owner(x)) { if (!(("owner", j) in listed)) fc_owner[++fc_nowner] = j; listed["owner", j] = 1 }
    else { if (!(("unsized", j) in listed)) { fc_unsized[++fc_nunsized] = j; fc_written[fc_nunsized] = size[x] } listed["unsized", j] = 1 }
  }
  for (k in fc_count) if (fc_count[k] >= 5) fc_active[k] = 1
  if (!nsized) return 0

  # the priority: in progress, then unblocks, then the order of the plan (a stable sort)
  fc_n = nopen
  for (i = 1; i <= nopen; i++) {
    x = open[i]; r = (state[x] == "in-progress" ? 1000000000 : 0) + unblocks[hdr_idof(x)]
    for (j = i - 1; j >= 1 && rank[j] < r; j--) { fc_key[j + 1] = fc_key[j]; rank[j + 1] = rank[j] }
    fc_key[j + 1] = x; rank[j + 1] = r
  }
  for (i = 1; i <= fc_n; i++) { j = hdr_idof(fc_key[i]); at[j] = at[j] " " i }
  fc_tokens_min = 0; fc_tokens_max = 0
  for (i = 1; i <= fc_n; i++) {
    x = fc_key[i]
    m = split(blockers[x], bs, ",")
    for (j = 1; j <= m; j++) {
      if (!(bs[j] in at)) continue
      q = split(at[bs[j]], ks, " ")
      for (k = 1; k <= q; k++) { fc_ndep[i]++; fc_out[ks[k], ++fc_nout[ks[k]]] = i }
    }
    if (!fc_sized(x)) continue
    fc_dur[i, 1] = fc_value(x, 1); fc_dur[i, 2] = fc_value(x, 2)
    fc_tokens_min += fc_value(x, 3); fc_tokens_max += fc_value(x, 4)
    m = split(owns_valid(owns[x]), g, ",")
    for (j = 1; j <= m; j++) if (g[j] != "") { fc_glob[i, ++fc_nglob[i]] = g[j]; fc_pre[i, fc_nglob[i]] = fc_prefix(g[j]); fc_suf[i, fc_nglob[i]] = fc_suffix(g[j]) }
  }
  for (n = 1; n <= 16; n++) {
    fc_waited = 0; a = fc_simulate(n, 1); r = fc_waited
    fc_waited = 0; b = fc_simulate(n, 2)
    fc_min[n] = (a < b) ? a : b; fc_max[n] = (a < b) ? b : a
    if (n > 1 && fc_min[n] > fc_min[n - 1]) fc_min[n] = fc_min[n - 1]
    if (n > 1 && fc_max[n] > fc_max[n - 1]) fc_max[n] = fc_max[n - 1]
    fc_lines = n
    # nobody waited for a worker: more of them change nothing
    if (!r && !fc_waited) break
  }
  while (fc_lines > 1 && fc_min[fc_lines] == fc_min[fc_lines - 1] && fc_max[fc_lines] == fc_max[fc_lines - 1]) fc_lines--
  return 1
}
