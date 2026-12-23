import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ApiHandler,
  readUser,
  ReportStore,
  RequestError,
  requireEnv,
  requireManager,
  type ApiResult,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus, ReportStatus } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const reports = new ReportStore(requireEnv("TABLE_NAME"));

const STATUSES = Object.values(ReportStatus);

type ListReportsEvent = Pick<APIGatewayProxyEventV2, "queryStringParameters"> & SignedInEvent;

/** `GET /reports?status=&cursor=`: lists the reports with one status in pages, for managers only. */
class ListReports extends ApiHandler<ListReportsEvent> {
  /**
   * Answers the request.
   *
   * @param {ListReportsEvent} event - The request, with the `status` in its query, and the
   *   `cursor` of the page if it is not the first.
   * @returns {Promise<ApiResult>} What to answer.
   * @throws {RequestError} If the caller made a mistake.
   */
  protected async answer({ queryStringParameters, ...event }: ListReportsEvent): Promise<ApiResult> {
    requireManager(readUser(event));
    const status = STATUSES.find((known) => known === queryStringParameters?.status);

    if (!status) throw new RequestError(HttpStatus.BadRequest, `"status" must be one of: ${STATUSES.join(", ")}`);

    return {
      status: HttpStatus.Ok,
      body: await reports.listByStatus(status, queryStringParameters?.cursor),
    };
  }
}

export const handler = new ListReports().handle;
