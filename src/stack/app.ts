import { App } from "aws-cdk-lib";
import { ExpenseApprovalStack } from "./expense-approval-stack";
import { currentStage, stackName } from "./naming";

const stage = currentStage();
new ExpenseApprovalStack(new App(), stackName(stage), {
  stage,
  localEndpoint: process.env.AWS_ENDPOINT_URL,
});
