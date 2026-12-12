using System.Net;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Notifications.Messaging;
using MintPlayer.Spark.WebPush;

namespace MintPlayer.Spark.Tests.Notifications;

/// <summary>
/// #800 D10: a push service that answers 429 or 5xx with a <c>Retry-After</c> asks to be left alone that long. The
/// delivery passes the hint on as a <see cref="RetryAfterException"/>, which parks the message for it at a fraction of an
/// attempt (R30, <c>RetryAfterTests</c>). Without a hint it is an ordinary failure, with the queue's backoff.
/// </summary>
public class WebPushDeliveryRetryTests
{
    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests)]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    public void A_retry_later_with_a_hint_is_a_RetryAfterException_with_that_hint(HttpStatusCode status)
    {
        var exception = WebPushDeliveryHandler.RetryLater(new WebPushResult(WebPushOutcome.RetryLater, status, TimeSpan.FromSeconds(120)));

        exception.Should().BeOfType<RetryAfterException>();
        ((RetryAfterException)exception).Delay.Should().Be(TimeSpan.FromSeconds(120));
        exception.Message.Should().Contain(((int)status).ToString());
    }

    [Fact]
    public void A_retry_later_without_a_hint_is_an_ordinary_failure()
    {
        var exception = WebPushDeliveryHandler.RetryLater(new WebPushResult(WebPushOutcome.RetryLater, HttpStatusCode.BadGateway));

        exception.Should().BeOfType<HttpRequestException>("the queue's backoff applies");
    }
}
