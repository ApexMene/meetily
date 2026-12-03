//! Fork: grouping of speaker embeddings and matching with known voices. Plain vectors, no I/O.

pub fn normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 1e-9 {
        v.iter_mut().for_each(|x| *x /= norm);
    }
}

/// Cosine similarity; 0 for empty, mismatched or zero vectors.
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let dot: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
    let (na, nb) = (a.iter().map(|x| x * x).sum::<f32>().sqrt(), b.iter().map(|x| x * x).sum::<f32>().sqrt());
    if na < 1e-9 || nb < 1e-9 {
        0.0
    } else {
        dot / (na * nb)
    }
}

/// Mean of unit vectors, re-normalised.
pub fn centroid(vectors: &[&[f32]]) -> Vec<f32> {
    let Some(first) = vectors.first() else { return Vec::new() };
    let len = first.len();
    let mut sum = vec![0.0_f32; len];
    for v in vectors.iter().filter(|v| v.len() == len) {
        sum.iter_mut().zip(*v).for_each(|(s, x)| *s += x);
    }
    normalize(&mut sum);
    sum
}

/// How the pieces of one meeting are grouped into voices.
#[derive(Clone, Copy, Debug)]
pub struct Grouping {
    /// Average-linkage stop: two groups merge while their mean cosine similarity is at least this.
    pub threshold: f32,
    /// Groups with less speech than this (seconds) join the most similar larger group.
    pub min_seconds: f64,
    /// Upper bound on the voices; the closest groups merge until it holds. None = automatic.
    pub max_voices: Option<usize>,
}

/// Group index of every embedding (unit vectors, `seconds` = speech length of each piece):
/// average-linkage agglomerative clustering stopped at `threshold`, then small groups absorbed,
/// then the optional voice cap. Indices are numbered by first appearance. Mirrors the bench
/// (`~/diar-eval/harness/algos.py`: `absorb_small(ahc(e, t), dur, min_seconds)`).
pub fn group(embeddings: &[Vec<f32>], seconds: &[f64], grouping: &Grouping) -> Vec<usize> {
    if embeddings.is_empty() {
        return Vec::new();
    }
    let labels = average_linkage(embeddings, grouping.threshold);
    let labels = absorb_small(embeddings, labels, seconds, grouping.min_seconds, grouping.max_voices);
    by_first_appearance(&labels)
}

/// Agglomerative clustering with average linkage on cosine distance (nearest-neighbour chain,
/// O(n²) time and memory), cut where the linkage similarity falls below `threshold`.
/// Same result as scipy `fcluster(linkage(e, "average", "cosine"), 1 - threshold, "distance")`.
pub fn average_linkage(embeddings: &[Vec<f32>], threshold: f32) -> Vec<usize> {
    let n = embeddings.len();
    if n <= 1 {
        return vec![0; n];
    }
    let unit: Vec<Vec<f64>> = embeddings
        .iter()
        .map(|v| {
            let norm = v.iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>().sqrt().max(1e-12);
            v.iter().map(|&x| x as f64 / norm).collect()
        })
        .collect();
    let mut dist = vec![0.0_f64; n * n];
    for a in 0..n {
        for b in a + 1..n {
            let dot: f64 = unit[a].iter().zip(&unit[b]).map(|(x, y)| x * y).sum();
            let d = (1.0 - dot).max(0.0);
            dist[a * n + b] = d;
            dist[b * n + a] = d;
        }
    }
    let mut size = vec![1usize; n];
    let mut active = vec![true; n];
    let mut merges: Vec<(usize, usize, f64)> = Vec::with_capacity(n - 1);
    let mut chain: Vec<usize> = Vec::new();
    let mut remaining = n;
    while remaining > 1 {
        if chain.is_empty() {
            chain.push((0..n).find(|&i| active[i]).unwrap_or(0));
        }
        let top = *chain.last().unwrap_or(&0);
        let previous = if chain.len() >= 2 { Some(chain[chain.len() - 2]) } else { None };
        // Nearest active cluster; on a tie prefer the previous chain element, so the chain ends.
        let mut best = usize::MAX;
        let mut best_d = f64::INFINITY;
        if let Some(p) = previous {
            best = p;
            best_d = dist[top * n + p];
        }
        for j in 0..n {
            if j != top && active[j] && dist[top * n + j] < best_d {
                best = j;
                best_d = dist[top * n + j];
            }
        }
        if Some(best) == previous {
            chain.pop();
            chain.pop();
            // Merge `best` into `top` (Lance-Williams update for average linkage).
            let (keep, gone) = (top.min(best), top.max(best));
            let (sk, sg) = (size[keep] as f64, size[gone] as f64);
            for j in 0..n {
                if active[j] && j != keep && j != gone {
                    let d = (sk * dist[keep * n + j] + sg * dist[gone * n + j]) / (sk + sg);
                    dist[keep * n + j] = d;
                    dist[j * n + keep] = d;
                }
            }
            size[keep] += size[gone];
            active[gone] = false;
            merges.push((keep, gone, best_d));
            remaining -= 1;
        } else {
            chain.push(best);
        }
    }
    // Flat clusters: apply only the merges at or below the cut (average linkage is monotone).
    let cut = 1.0 - threshold as f64;
    let mut parent: Vec<usize> = (0..n).collect();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    for &(a, b, d) in &merges {
        if d <= cut + 1e-12 {
            let (ra, rb) = (root(&mut parent, a), root(&mut parent, b));
            parent[rb] = ra;
        }
    }
    let roots: Vec<usize> = (0..n).map(|i| root(&mut parent, i)).collect();
    by_first_appearance(&roots)
}

/// Duration-weighted centroid of every group (unit length).
pub fn weighted_centroids(embeddings: &[Vec<f32>], labels: &[usize], seconds: &[f64]) -> Vec<Vec<f32>> {
    let count = labels.iter().copied().max().map_or(0, |m| m + 1);
    let dim = embeddings.first().map_or(0, |e| e.len());
    let mut sums = vec![vec![0.0_f64; dim]; count];
    for ((e, &l), &w) in embeddings.iter().zip(labels).zip(seconds) {
        sums[l].iter_mut().zip(e).for_each(|(s, &x)| *s += x as f64 * w);
    }
    sums.into_iter()
        .map(|s| {
            let norm = s.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-9);
            s.iter().map(|x| (x / norm) as f32).collect()
        })
        .collect()
}

fn dot(a: &[f32], b: &[f32]) -> f64 {
    a.iter().zip(b).map(|(&x, &y)| x as f64 * y as f64).sum()
}

fn first_max(values: impl Iterator<Item = f64>) -> usize {
    let mut best = (0, f64::NEG_INFINITY);
    for (i, v) in values.enumerate() {
        if v > best.1 {
            best = (i, v);
        }
    }
    best.0
}

/// Renumber labels 0.. keeping their relative order (bench `_compact`).
fn compact(labels: &[usize]) -> Vec<usize> {
    let mut used: Vec<usize> = labels.to_vec();
    used.sort_unstable();
    used.dedup();
    labels.iter().map(|l| used.binary_search(l).unwrap_or(0)).collect()
}

/// Groups with less than `min_seconds` of speech join the most similar group that has enough
/// (if none has enough, the longest one); then, with `max_voices`, the two most similar groups
/// merge until the cap holds. Mirrors the bench `absorb_small(..., floor_cos=-1)`.
pub fn absorb_small(embeddings: &[Vec<f32>], labels: Vec<usize>, seconds: &[f64], min_seconds: f64, max_voices: Option<usize>) -> Vec<usize> {
    let mut labels = compact(&labels);
    loop {
        let count = labels.iter().copied().max().map_or(0, |m| m + 1);
        let mut secs = vec![0.0_f64; count];
        for (&l, &s) in labels.iter().zip(seconds) {
            secs[l] += s;
        }
        let mut large: Vec<usize> = (0..count).filter(|&k| secs[k] >= min_seconds).collect();
        if large.is_empty() {
            large.push(first_max(secs.iter().copied()));
        }
        let centers = weighted_centroids(embeddings, &labels, seconds);
        let mut changed = false;
        for k in 0..count {
            if large.contains(&k) || !labels.contains(&k) {
                continue;
            }
            let j = large[first_max(large.iter().map(|&g| dot(&centers[g], &centers[k])))];
            labels.iter_mut().filter(|l| **l == k).for_each(|l| *l = j);
            changed = true;
        }
        labels = compact(&labels);
        let count = labels.iter().copied().max().map_or(0, |m| m + 1);
        if max_voices.is_some_and(|cap| cap >= 1 && count > cap) {
            let centers = weighted_centroids(embeddings, &labels, seconds);
            let mut best = (0, 1, f64::NEG_INFINITY);
            for a in 0..count {
                for b in 0..count {
                    let s = if a == b { -9.0 } else { dot(&centers[a], &centers[b]) };
                    if s > best.2 {
                        best = (a, b, s);
                    }
                }
            }
            let (keep, gone) = (best.0.min(best.1), best.0.max(best.1));
            labels.iter_mut().filter(|l| **l == gone).for_each(|l| *l = keep);
            labels = compact(&labels);
            continue;
        }
        if !changed {
            return labels;
        }
    }
}

/// Index of the most similar centroid for every embedding (short turns: they get a voice but
/// never create one).
pub fn nearest(embeddings: &[Vec<f32>], centroids: &[Vec<f32>]) -> Vec<usize> {
    embeddings.iter().map(|e| first_max(centroids.iter().map(|c| dot(c, e)))).collect()
}

/// Renumber labels by first appearance (input order).
pub fn by_first_appearance(labels: &[usize]) -> Vec<usize> {
    let mut seen: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
    labels
        .iter()
        .map(|&l| {
            let next = seen.len();
            *seen.entry(l).or_insert(next)
        })
        .collect()
}

/// Index of the best known voice for `embedding` when at least `threshold` similar.
pub fn best_match<'a>(embedding: &[f32], known: impl Iterator<Item = &'a [f32]>, threshold: f32) -> Option<(usize, f32)> {
    known
        .enumerate()
        .map(|(i, voice)| (i, cosine(voice, embedding)))
        .filter(|(_, score)| *score >= threshold)
        .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit(v: &[f32]) -> Vec<f32> {
        let mut v = v.to_vec();
        normalize(&mut v);
        v
    }

    #[test]
    fn cosine_basics() {
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-6);
        assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
        assert_eq!(cosine(&[1.0], &[1.0, 0.0]), 0.0);
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
    }

    #[test]
    fn clusters_two_voices_numbered_by_appearance() {
        let a = [unit(&[1.0, 0.1, 0.0]), unit(&[0.9, 0.0, 0.1]), unit(&[1.0, 0.0, 0.0])];
        let b = [unit(&[0.0, 1.0, 0.1]), unit(&[0.1, 0.9, 0.0])];
        let embeddings = vec![a[0].clone(), b[0].clone(), a[1].clone(), b[1].clone(), a[2].clone()];
        let seconds = vec![20.0; embeddings.len()];
        let g = Grouping { threshold: 0.8, min_seconds: 10.0, max_voices: None };
        assert_eq!(group(&embeddings, &seconds, &g), vec![0, 1, 0, 1, 0]);
    }

    #[test]
    fn empty_and_single_input() {
        let g = Grouping { threshold: 0.5, min_seconds: 10.0, max_voices: None };
        assert!(group(&[], &[], &g).is_empty());
        assert_eq!(group(&[unit(&[1.0, 0.0])], &[1.0], &g), vec![0]);
    }

    #[test]
    fn average_linkage_uses_the_mean_not_the_closest_pair() {
        // c is close to b only; average(a,b)->c similarity is below 0.7, single linkage would merge.
        let a = unit(&[1.0, 0.0, 0.0]);
        let b = unit(&[0.8, 0.6, 0.0]);
        let c = unit(&[0.2, 1.0, 0.0]);
        assert_eq!(average_linkage(&[a, b, c], 0.7), vec![0, 0, 1]);
    }

    #[test]
    fn small_groups_join_the_most_similar_large_group() {
        let a = unit(&[1.0, 0.0, 0.0]);
        let b = unit(&[0.0, 1.0, 0.0]);
        let small = unit(&[0.3, 1.0, 0.2]);
        let embeddings = vec![a.clone(), a, b.clone(), b, small];
        let seconds = [20.0, 20.0, 20.0, 20.0, 3.0];
        let g = Grouping { threshold: 0.99, min_seconds: 10.0, max_voices: None };
        assert_eq!(group(&embeddings, &seconds, &g), vec![0, 0, 1, 1, 1]);
        let few = Grouping { threshold: 0.99, min_seconds: 0.0, max_voices: None };
        assert_eq!(group(&embeddings, &seconds, &few), vec![0, 0, 1, 1, 2]);
    }

    #[test]
    fn voice_cap_merges_the_closest_groups() {
        let e = vec![unit(&[1.0, 0.0, 0.0]), unit(&[0.0, 1.0, 0.0]), unit(&[0.0, 0.9, 0.5])];
        let g = Grouping { threshold: 0.99, min_seconds: 0.0, max_voices: Some(2) };
        assert_eq!(group(&e, &[20.0; 3], &g), vec![0, 1, 1]);
    }

    #[test]
    fn short_turns_take_the_nearest_voice() {
        let c = vec![unit(&[1.0, 0.0]), unit(&[0.0, 1.0])];
        assert_eq!(nearest(&[unit(&[0.2, 1.0]), unit(&[1.0, 0.4])], &c), vec![1, 0]);
    }

    #[test]
    fn matches_the_closest_known_voice_above_the_threshold() {
        let known = [unit(&[1.0, 0.0]), unit(&[0.0, 1.0])];
        let probe = unit(&[0.1, 1.0]);
        let found = best_match(&probe, known.iter().map(|v| v.as_slice()), 0.6);
        assert_eq!(found.map(|(i, _)| i), Some(1));
        assert!(best_match(&unit(&[1.0, 1.0]), known.iter().map(|v| v.as_slice()), 0.9).is_none());
    }
}
