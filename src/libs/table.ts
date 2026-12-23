import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type PutCommandInput,
  type QueryCommandInput,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import type { JsonObject } from "./http";
import type { ItemKey } from "./reports";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

/** An item to save, with its key. */
type TableItem = ItemKey & NonNullable<PutCommandInput["Item"]>;

/** What to change in an item, and the condition for it. */
type ItemUpdate = Readonly<Omit<NonNullable<TransactItem["Update"]>, "TableName" | "Key">>;

/** Which items to read, and from which index. */
type TableQuery = Readonly<Omit<QueryCommandInput, "TableName">>;

/** One page of a query's result. */
interface TablePage {
  /** In the order of their sort key. */
  readonly items: readonly JsonObject[];
  /**
   * Where the next page starts. Missing only on the last page: a page can be short, or even empty,
   * and still not be the last one.
   */
  readonly lastKey?: JsonObject;
}

/** One write of a transaction. */
type TableWrite =
  | { readonly kind: "put"; readonly item: TableItem }
  | { readonly kind: "update"; readonly key: ItemKey; readonly update: ItemUpdate }
  | { readonly kind: "delete"; readonly key: ItemKey };

/**
 * The app's DynamoDB table. Use it instead of a DynamoDB client. Every method throws the SDK's
 * errors unchanged, such as `ConditionalCheckFailedException`.
 */
export class Table {
  private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient());

  /**
   * Creates the client too, so create the table once, outside the handler.
   *
   * @param {string} name - The table's name.
   */
  constructor(private readonly name: string) {}

  /**
   * Reads one item with strong consistency, so a decision never relies on old data.
   *
   * @param {ItemKey} key - The item's primary key.
   * @returns {Promise<JsonObject | undefined>} The item, or `undefined` if there is none.
   */
  async get(key: ItemKey): Promise<JsonObject | undefined> {
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.name,
      Key: key,
      ConsistentRead: true,
    }));

    return Item;
  }

  /**
   * Reads one page of the items that match: at most 1 MB, or the query's `Limit`. For the next page,
   * repeat the query with `lastKey` as its `ExclusiveStartKey`.
   *
   * @param {TableQuery} query - The key condition, and the index if it is not the table itself.
   * @returns {Promise<TablePage>} The items, and where the next page starts.
   */
  async query(query: TableQuery): Promise<TablePage> {
    const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
      TableName: this.name,
      ...query,
    }));

    return { items: Items, lastKey: LastEvaluatedKey };
  }

  /**
   * Saves an item. Replaces the one with the same key, if there is one.
   *
   * @param {TableItem} item - The whole item.
   */
  async put(item: TableItem): Promise<void> {
    await this.client.send(new PutCommand({ TableName: this.name, Item: item }));
  }

  /**
   * Changes some attributes of an item. Without a condition, it creates an item that is missing.
   *
   * @param {ItemKey} key - The item's primary key.
   * @param {ItemUpdate} update - What to change, and the condition for it.
   */
  async update(key: ItemKey, update: ItemUpdate): Promise<void> {
    await this.client.send(new UpdateCommand({ TableName: this.name, Key: key, ...update }));
  }

  /**
   * Deletes an item. Does nothing if there is none, so it is safe to repeat.
   *
   * @param {ItemKey} key - The item's primary key.
   */
  async delete(key: ItemKey): Promise<void> {
    await this.client.send(new DeleteCommand({ TableName: this.name, Key: key }));
  }

  /**
   * Does all the writes, or none of them.
   *
   * @param {string} requestToken - The same for every attempt, at most 36 characters. Makes a retry
   *   succeed when the first attempt was saved but its answer got lost.
   * @param {readonly TableWrite[]} writes - At most 100, each for a different item.
   */
  async transact(requestToken: string, writes: readonly TableWrite[]): Promise<void> {
    await this.client.send(
      new TransactWriteCommand({
        ClientRequestToken: requestToken,
        TransactItems: writes.map((write) => this.toTransactItem(write)),
      }),
    );
  }

  /**
   * Translates a write to what the SDK expects.
   *
   * @param {TableWrite} write - The write.
   * @returns {TransactItem} The same write, with the table's name.
   */
  private toTransactItem(write: TableWrite): TransactItem {
    if (write.kind === "put") return { Put: { TableName: this.name, Item: write.item } };
    if (write.kind === "delete") return { Delete: { TableName: this.name, Key: write.key } };

    return { Update: { TableName: this.name, Key: write.key, ...write.update } };
  }
}
