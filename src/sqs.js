"use strict";

const { SQSClient, SendMessageCommand } = require("@aws-sdk/client-sqs");

function createSqsSender({ region, queueUrl, client } = {}) {
  const sqsClient = client || new SQSClient({ region: region || "ap-south-1" });

  return {
    async sendOrderId(orderId) {
      if (!queueUrl) {
        throw new Error("SQS_QUEUE_URL is not configured.");
      }

      const command = new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify({ orderId: Number(orderId) }),
      });

      const result = await sqsClient.send(command);
      return { messageId: result.MessageId || null };
    },
  };
}

module.exports = { createSqsSender };
