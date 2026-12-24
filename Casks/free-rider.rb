cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.47.0"
  sha256 arm:   "69eb0720ce558330bb8c95d039e5a42050cf6bd7064e2f0d2099ea2a07961c3d",
         intel: "a106462302edd5272ba36b483df0c188274f7bf6ea6f78f8e1b729c35ac4c7e1"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
