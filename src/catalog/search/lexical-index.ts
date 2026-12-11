import { toQueryTerms, toSearchTerms } from "./search-text.js";

/**
 * A small BM25 index over weighted fields: a term found in a field counts that field's weight, so
 * a match in a command's name counts more than one in its summary. Everything is computed from the
 * documents alone, so the same documents and query always give the same scores and the same order.
 */

/** How quickly repeats of a term stop adding to the score (BM25's k1). */
const TERM_SATURATION = 1.2;
/** How much a long document is discounted against the average (BM25's b). */
const LENGTH_NORMALISATION = 0.75;
/** The smoothing in BM25's inverse document frequency. */
const FREQUENCY_SMOOTHING = 0.5;

/** One field of a document: its text and how much a match in it counts. */
export interface WeightedField {
  /** The field's text. */
  readonly text: string;
  /** What one term found in it counts; above zero. */
  readonly weight: number;
}

/** A document to index, identified by its unique name. */
export interface IndexedDocument {
  /** The document's unique name. */
  readonly name: string;
  /** Its fields. */
  readonly fields: readonly WeightedField[];
}

/** A document and its score for a query. */
export interface RankedDocument<Document extends IndexedDocument> {
  /** The document, as it was indexed. */
  readonly document: Document;
  /** Its score; above zero. */
  readonly score: number;
}

/** A searchable index. */
export interface LexicalIndex<Document extends IndexedDocument> {
  /**
   * Ranks the documents that match a query: highest score first, ties broken by name.
   *
   * @param query - Free text.
   * @param maxTerms - The most query terms used; the rest are ignored.
   * @returns Every matching document, possibly none.
   */
  rank(query: string, maxTerms: number): RankedDocument<Document>[];
}

/** A document after analysis: weighted term frequencies and weighted length. */
interface AnalysedDocument {
  readonly frequencies: ReadonlyMap<string, number>;
  readonly length: number;
}

/** The corpus statistics scoring needs. */
interface CorpusStatistics {
  readonly documentCount: number;
  readonly averageLength: number;
  readonly documentFrequencies: ReadonlyMap<string, number>;
}

/** Weighs every term of every field of a document. */
function analyse(document: IndexedDocument): AnalysedDocument {
  const frequencies = new Map<string, number>();
  let length = 0;
  for (const field of document.fields) {
    for (const term of toSearchTerms(field.text)) {
      frequencies.set(term, (frequencies.get(term) ?? 0) + field.weight);
      length += field.weight;
    }
  }
  return { frequencies, length };
}

/** Counts the documents and how many hold each term. */
function corpusStatistics(documents: readonly AnalysedDocument[]): CorpusStatistics {
  const documentFrequencies = new Map<string, number>();
  for (const document of documents) {
    for (const term of document.frequencies.keys()) {
      documentFrequencies.set(term, (documentFrequencies.get(term) ?? 0) + 1);
    }
  }
  const totalLength = documents.reduce((sum, document) => sum + document.length, 0);
  const documentCount = documents.length;
  return { documentCount, averageLength: totalLength / documentCount, documentFrequencies };
}

/** BM25's inverse document frequency of a term: rare terms count more. */
function inverseFrequency(statistics: CorpusStatistics, term: string): number {
  const holding = statistics.documentFrequencies.get(term) ?? 0;
  const rarity =
    (statistics.documentCount - holding + FREQUENCY_SMOOTHING) / (holding + FREQUENCY_SMOOTHING);
  return Math.log(1 + rarity);
}

/** A document's BM25 score for a set of distinct terms. */
function scoreOf(
  statistics: CorpusStatistics,
  document: AnalysedDocument,
  terms: readonly string[],
): number {
  const relativeLength = document.length / statistics.averageLength;
  const lengthFactor = 1 - LENGTH_NORMALISATION + LENGTH_NORMALISATION * relativeLength;
  return terms.reduce((sum, term) => {
    const frequency = document.frequencies.get(term) ?? 0;
    const saturated =
      (frequency * (TERM_SATURATION + 1)) / (frequency + TERM_SATURATION * lengthFactor);
    return sum + inverseFrequency(statistics, term) * saturated;
  }, 0);
}

/** Orders by score, highest first, then by name in code-unit order. */
function compareRanked(
  left: RankedDocument<IndexedDocument>,
  right: RankedDocument<IndexedDocument>,
): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }
  const [leftName, rightName] = [left.document.name, right.document.name];
  return Number(leftName > rightName) - Number(leftName < rightName);
}

/**
 * Builds an index over documents.
 *
 * @param documents - At least one document; names must be unique. Each is returned as given.
 * @returns The index.
 */
export function buildLexicalIndex<Document extends IndexedDocument>(
  documents: readonly Document[],
): LexicalIndex<Document> {
  const analysed = documents.map((document) => ({ document, terms: analyse(document) }));
  const statistics = corpusStatistics(analysed.map((entry) => entry.terms));
  return {
    rank(query, maxTerms) {
      const terms = [...new Set(toQueryTerms(query).slice(0, maxTerms))];
      return analysed
        .map((entry) => ({
          document: entry.document,
          score: scoreOf(statistics, entry.terms, terms),
        }))
        .filter((ranked) => ranked.score > 0)
        .sort(compareRanked);
    },
  };
}
