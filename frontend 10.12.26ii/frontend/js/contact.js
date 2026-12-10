
document.addEventListener("DOMContentLoaded", () => {

  const form = document.getElementById("contactForm");

  if (!form) return;

  const button = document.getElementById("contactSubmit");
  const response = document.getElementById("contactResponse");

  form.addEventListener("submit", async (event) => {

    event.preventDefault();

    const formData = Object.fromEntries(
      new FormData(form).entries()
    );

    button.disabled = true;
    button.textContent = "Sending...";
    response.textContent = "";

    try {

      const result = await fetch(
        `${window.API_BASE_URL}/contact`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(formData),
        }
      );

      const data = await result.json();

      if (!result.ok || !data.success) {
        throw new Error(
          data.message || "Unable to send your message."
        );
      }

      response.textContent = data.message;
      response.style.color = "green";

      form.reset();

    } catch (error) {

      console.error("Contact form error:", error);

      response.textContent =
        error.message || "Something went wrong. Please try again.";

      response.style.color = "red";

    } finally {

      button.disabled = false;
      button.textContent = "Send Message";

    }

  });

});
