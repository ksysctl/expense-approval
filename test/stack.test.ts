import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { test } from "vitest";
import { ExpenseApprovalStack } from "../lib/expense-approval-stack";

const template = Template.fromStack(new ExpenseApprovalStack(new App(), "Test"));

test("the table is keyed by pk and sk, and is deleted with the stack", () => {
  template.hasResource("AWS::DynamoDB::Table", {
    DeletionPolicy: "Delete",
    Properties: {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
    },
  });
});
