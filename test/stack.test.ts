import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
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

test("the create function may only write items to the table", () => {
  template.hasResourceProperties("AWS::Lambda::Function", {
    Runtime: "nodejs24.x",
    Environment: { Variables: { TABLE_NAME: Match.anyValue() } },
  });
  template.hasResourceProperties("AWS::IAM::Policy", {
    PolicyDocument: { Statement: [Match.objectLike({ Action: "dynamodb:PutItem", Effect: "Allow" })] },
  });
});
