import { CfnOutput, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";

export const STACK_NAME = "ExpenseApproval";

export class ExpenseApprovalStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const table = new Table(this, "ReportsTable", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // Practice data only: `npm run destroy` must leave nothing behind.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new CfnOutput(this, "TableName", { value: table.tableName });
  }
}
