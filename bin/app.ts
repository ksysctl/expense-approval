import { App } from "aws-cdk-lib";
import { ExpenseApprovalStack, STACK_NAME } from "../lib/expense-approval-stack";

new ExpenseApprovalStack(new App(), STACK_NAME);
