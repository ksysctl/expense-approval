import { App } from "aws-cdk-lib";
import { ExpenseApprovalStack } from "../lib/expense-approval-stack";
import { currentStage, stackName } from "../lib/naming";

const stage = currentStage();
new ExpenseApprovalStack(new App(), stackName(stage), { stage });
